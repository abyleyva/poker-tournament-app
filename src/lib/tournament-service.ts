import { and, eq, lt } from "drizzle-orm";
import { db } from "@/db";
import { appSettings, blindLevels, chipDenominations, players, prizes, tournaments } from "@/db/schema";
import { generateToken } from "./tokens";
import { computeAdvancedClock } from "./tournament-logic";
import { DEFAULT_THEME_COLOR, isThemeColorId } from "./theme";
import { DEFAULT_SCREEN_LAYOUT, isScreenLayoutId } from "./screen-layout";
import { DEFAULT_FEE_MODE, isFeeMode, type FeeMode } from "./organizer-fee";
import { getEntryWindows, type EntryWindows } from "./entry-rules";

// Logos are stored inline as data URLs (no external file storage configured
// for this project), so we cap how large one can be to keep DB rows small.
const MAX_LOGO_DATA_URL_LENGTH = 400_000; // ~300KB of image data, base64-encoded
const APP_SETTINGS_ID = "global";

function assertValidLogoUrl(logoUrl: string | null | undefined) {
  if (!logoUrl) return;
  if (!logoUrl.startsWith("data:image/")) {
    throw new ValidationError("El logo debe ser una imagen válida.");
  }
  if (logoUrl.length > MAX_LOGO_DATA_URL_LENGTH) {
    throw new ValidationError("La imagen del logo es demasiado grande. Usa una versión más pequeña o comprimida.");
  }
}

/**
 * Normalizes the organizer's administration/management/logistics fee before
 * it's stored: an invalid mode falls back to "none", a percentage is clamped
 * to [0, 100], and a fixed amount is clamped to [0, buyIn] so it can never
 * exceed (and therefore never zero out or make negative) the buy-in it's
 * retained from.
 */
function normalizeFee(
  feeMode: string | null | undefined,
  feeValue: number | null | undefined,
  buyIn: number
): { feeMode: FeeMode; feeValue: number } {
  const mode = isFeeMode(feeMode) ? feeMode : DEFAULT_FEE_MODE;
  const rawValue = feeValue ?? 0;

  if (mode === "percentage") {
    return { feeMode: mode, feeValue: Math.min(Math.max(rawValue, 0), 100) };
  }
  if (mode === "fixed") {
    return { feeMode: mode, feeValue: Math.min(Math.max(rawValue, 0), Math.max(0, buyIn)) };
  }
  return { feeMode: "none", feeValue: 0 };
}

/**
 * Once a tournament has left "draft", its retention/fee configuration is
 * locked server-side — not just disabled in the UI — because it directly
 * affects how much money players have already paid into the prize pool.
 * Allowing it to change mid-tournament (or after) would be unfair to
 * whoever already paid a buy-in/rebuy/add-on under the previous terms.
 */
function assertFeeLockedIfStarted(
  tournament: { status: string; feeMode: string; feeValue: number; feeAppliesToRebuyAddOn: boolean },
  patch: { feeMode?: FeeMode; feeValue?: number; feeAppliesToRebuyAddOn?: boolean }
) {
  if (tournament.status === "draft") return;

  const changesMode = patch.feeMode !== undefined && patch.feeMode !== tournament.feeMode;
  const changesValue = patch.feeValue !== undefined && patch.feeValue !== tournament.feeValue;
  const changesRebuyAddOn =
    patch.feeAppliesToRebuyAddOn !== undefined &&
    patch.feeAppliesToRebuyAddOn !== tournament.feeAppliesToRebuyAddOn;

  if (changesMode || changesValue || changesRebuyAddOn) {
    throw new ValidationError(
      "El torneo ya inició: la retención por administración no se puede modificar."
    );
  }
}

export type LevelInput = {
  order: number;
  isBreak: boolean;
  isAddOnBreak?: boolean;
  smallBlind?: number | null;
  bigBlind?: number | null;
  ante?: number | null;
  durationMinutes: number;
  breakLabel?: string | null;
};

export type PrizeInputRow = { position: number; percentage: number };

export type ChipDenominationPhase = "initial" | "rebuy" | "addon" | "dealer_addon";
export type ChipDenominationInput = {
  phase: ChipDenominationPhase;
  value: number;
  color: string;
  count: number;
};

export type CreateTournamentInput = {
  name: string;
  language?: string;
  currency: string;
  buyIn: number;
  startingStack: number;
  allowRebuy: boolean;
  rebuyPrice?: number | null;
  rebuyStack?: number | null;
  maxRebuys?: number | null;
  allowAddOn: boolean;
  addOnPrice?: number | null;
  addOnStack?: number | null;
  // Propina opcional a los dealers — nunca se descuenta de la bolsa de
  // premios (ver el comentario en src/db/schema.ts). Solo alimenta la
  // pestaña "Chips Summary".
  allowDealerAddOn?: boolean;
  dealerAddOnPrice?: number | null;
  dealerAddOnStack?: number | null;
  // Planeación manual de fichas físicas (pestaña "Chips Summary"), sin
  // efecto en la bolsa de premios ni en el conteo real de fichas de cada
  // jugador.
  expectedPlayers?: number | null;
  expectedRebuys?: number | null;
  expectedAddOns?: number | null;
  expectedDealerAddOns?: number | null;
  chipDenominations?: ChipDenominationInput[];
  feeMode?: string | null;
  feeValue?: number | null;
  feeAppliesToRebuyAddOn?: boolean;
  themeColor?: string | null;
  screenLayout?: string | null;
  logoUrl?: string | null;
  // "Talking host" voice narration (level changes, breaks, winner). See the
  // comment on the schema column.
  narratorEnabled?: boolean;
  levels: LevelInput[];
  prizes: PrizeInputRow[];
};

export class NotFoundError extends Error {}
export class ForbiddenError extends Error {}
export class ValidationError extends Error {}

export async function createTournament(input: CreateTournamentInput) {
  if (!input.name?.trim()) throw new ValidationError("El nombre del torneo es obligatorio.");
  if (!input.levels || input.levels.length === 0)
    throw new ValidationError("Debes definir al menos un nivel de ciegas.");
  assertValidLogoUrl(input.logoUrl);
  assertValidAddOnBreak(input.levels);
  assertAddOnBreakAllowed(input.levels, input.allowAddOn);

  const adminToken = generateToken();
  const normalizedFee = normalizeFee(input.feeMode, input.feeValue, input.buyIn);

  const [tournament] = await db
    .insert(tournaments)
    .values({
      name: input.name.trim(),
      language: input.language ?? "es",
      currency: input.currency,
      buyIn: input.buyIn,
      startingStack: input.startingStack,
      allowRebuy: input.allowRebuy,
      rebuyPrice: input.allowRebuy ? input.rebuyPrice ?? 0 : null,
      rebuyStack: input.allowRebuy ? input.rebuyStack ?? input.startingStack : null,
      maxRebuys: input.allowRebuy ? normalizeMaxRebuys(input.maxRebuys) : null,
      allowAddOn: input.allowAddOn,
      addOnPrice: input.allowAddOn ? input.addOnPrice ?? 0 : null,
      logoUrl: input.logoUrl || null,
      addOnStack: input.allowAddOn ? input.addOnStack ?? input.startingStack : null,
      allowDealerAddOn: !!input.allowDealerAddOn,
      dealerAddOnPrice: input.allowDealerAddOn ? input.dealerAddOnPrice ?? 0 : null,
      dealerAddOnStack: input.allowDealerAddOn ? input.dealerAddOnStack ?? input.startingStack : null,
      expectedPlayers: input.expectedPlayers ?? null,
      expectedRebuys: input.expectedRebuys ?? null,
      expectedAddOns: input.expectedAddOns ?? null,
      expectedDealerAddOns: input.expectedDealerAddOns ?? null,
      feeMode: normalizedFee.feeMode,
      feeValue: normalizedFee.feeValue,
      feeAppliesToRebuyAddOn: !!input.feeAppliesToRebuyAddOn,
      themeColor: isThemeColorId(input.themeColor) ? input.themeColor : DEFAULT_THEME_COLOR,
      screenLayout: isScreenLayoutId(input.screenLayout) ? input.screenLayout : DEFAULT_SCREEN_LAYOUT,
      narratorEnabled: !!input.narratorEnabled,
      status: "draft",
      currentLevelIndex: 0,
      adminToken,
    })
    .returning();

  if (input.levels.length > 0) {
    await db.insert(blindLevels).values(
      input.levels.map((lvl) => ({
        tournamentId: tournament.id,
        order: lvl.order,
        isBreak: lvl.isBreak,
        isAddOnBreak: lvl.isBreak && !!lvl.isAddOnBreak,
        smallBlind: lvl.isBreak ? null : lvl.smallBlind ?? null,
        bigBlind: lvl.isBreak ? null : lvl.bigBlind ?? null,
        ante: lvl.isBreak ? null : lvl.ante ?? null,
        durationMinutes: lvl.durationMinutes,
        breakLabel: lvl.isBreak ? lvl.breakLabel ?? "Descanso" : null,
      }))
    );
  }

  if (input.prizes.length > 0) {
    await db.insert(prizes).values(
      input.prizes.map((p) => ({
        tournamentId: tournament.id,
        position: p.position,
        percentage: p.percentage,
      }))
    );
  }

  if (input.chipDenominations && input.chipDenominations.length > 0) {
    await db.insert(chipDenominations).values(
      input.chipDenominations.map((d, idx) => ({
        tournamentId: tournament.id,
        phase: d.phase,
        order: idx,
        value: d.value,
        color: d.color,
        count: d.count,
      }))
    );
  }

  return tournament;
}

async function fetchFull(tournamentId: string) {
  const tournament = await db.query.tournaments.findFirst({
    where: eq(tournaments.id, tournamentId),
  });
  if (!tournament) throw new NotFoundError("Torneo no encontrado.");

  const [levels, playerRows, prizeRows, chipDenominationRows] = await Promise.all([
    db.query.blindLevels.findMany({
      where: eq(blindLevels.tournamentId, tournamentId),
      orderBy: (t, { asc }) => [asc(t.order)],
    }),
    db.query.players.findMany({
      where: eq(players.tournamentId, tournamentId),
      orderBy: (t, { asc }) => [asc(t.createdAt)],
    }),
    db.query.prizes.findMany({
      where: eq(prizes.tournamentId, tournamentId),
      orderBy: (t, { asc }) => [asc(t.position)],
    }),
    db.query.chipDenominations.findMany({
      where: eq(chipDenominations.tournamentId, tournamentId),
      orderBy: (t, { asc }) => [asc(t.order)],
    }),
  ]);

  return { tournament, levels, players: playerRows, prizes: prizeRows, chipDenominations: chipDenominationRows };
}

/** Advances the clock if needed (server-authoritative) and persists the change. */
async function tick(tournamentId: string) {
  const {
    tournament,
    levels,
    players: playerRows,
    prizes: prizeRows,
    chipDenominations: chipDenominationRows,
  } = await fetchFull(tournamentId);

  const advanced = computeAdvancedClock(
    {
      status: tournament.status,
      currentLevelIndex: tournament.currentLevelIndex,
      levelEndsAt: tournament.levelEndsAt,
      remainingSeconds: tournament.remainingSeconds,
    },
    levels.map((l) => ({ durationMinutes: l.durationMinutes })),
    new Date()
  );

  const changed =
    advanced.status !== tournament.status ||
    advanced.currentLevelIndex !== tournament.currentLevelIndex ||
    advanced.levelEndsAt?.getTime() !== tournament.levelEndsAt?.getTime();

  if (changed) {
    await db
      .update(tournaments)
      .set({
        status: advanced.status,
        currentLevelIndex: advanced.currentLevelIndex,
        levelEndsAt: advanced.levelEndsAt,
        remainingSeconds: advanced.remainingSeconds,
        updatedAt: new Date(),
      })
      .where(eq(tournaments.id, tournamentId));

    return {
      tournament: { ...tournament, ...advanced },
      levels,
      players: playerRows,
      prizes: prizeRows,
      chipDenominations: chipDenominationRows,
    };
  }

  return { tournament, levels, players: playerRows, prizes: prizeRows, chipDenominations: chipDenominationRows };
}

export async function getTournamentState(tournamentId: string) {
  return tick(tournamentId);
}

export function assertAdmin(tournamentAdminToken: string, provided: string | null | undefined) {
  if (!provided || provided !== tournamentAdminToken) {
    throw new ForbiddenError("Token de administrador inválido.");
  }
}

// App-wide settings (currently just the app's own logo, shown alongside each
// tournament's logo). Editable from the Home page, before any tournament
// exists, so — like the rest of this login-free app — it isn't gated behind
// a token. It's a low-stakes cosmetic setting; anyone who can reach the app's
// Home page can change it.
export async function getAppSettings() {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.id, APP_SETTINGS_ID));
  return row ?? null;
}

export async function updateAppLogo(logoUrl: string | null) {
  assertValidLogoUrl(logoUrl);

  await db
    .insert(appSettings)
    .values({ id: APP_SETTINGS_ID, logoUrl, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.id, set: { logoUrl, updatedAt: new Date() } });

  return getAppSettings();
}

// Once a tournament has left "draft" (the clock has started at least once),
// existing blind levels can no longer be edited, reordered, or removed — only
// new ones appended at the end. This lets the organizer keep a tournament
// going past its originally-planned last level (e.g. players are still
// active when the clock is about to run out) without being able to rewrite
// levels that have already been played or are currently in progress.
// Only one break can be the "Add-on Break" (rebuys close when it starts and
// the add-on is sold during it), and it can't be the very first level because
// there would be no rebuy period before it.
function assertValidAddOnBreak(levels: LevelInput[]) {
  const sorted = [...levels].sort((a, b) => a.order - b.order);
  const marked = sorted.filter((l) => l.isAddOnBreak);
  if (marked.length === 0) return;
  if (marked.length > 1) {
    throw new ValidationError("Solo un descanso puede ser el Add-on Break.");
  }
  if (!marked[0].isBreak) {
    throw new ValidationError("El Add-on Break debe ser un descanso.");
  }
  if (sorted[0] === marked[0]) {
    throw new ValidationError("El Add-on Break no puede ser el primer elemento: antes debe haber al menos un nivel de rebuys.");
  }
}

// An Add-on Break only makes sense when the add-on is enabled.
function assertAddOnBreakAllowed(levels: LevelInput[], allowAddOn: boolean) {
  if (!allowAddOn && levels.some((l) => l.isBreak && l.isAddOnBreak)) {
    throw new ValidationError("Activa «Permitir add-on» para poder marcar un Add-on Break.");
  }
}

function assertLevelsAppendOnly(existing: { order: number; isBreak: boolean; isAddOnBreak?: boolean; smallBlind: number | null; bigBlind: number | null; ante: number | null; durationMinutes: number; breakLabel: string | null }[], incoming: LevelInput[]) {
  if (incoming.length < existing.length) {
    throw new ValidationError(
      "El torneo ya inició: no se pueden quitar ni reordenar niveles existentes, solo agregar nuevos al final."
    );
  }

  const sortedExisting = [...existing].sort((a, b) => a.order - b.order);
  const sortedIncoming = [...incoming].sort((a, b) => a.order - b.order);

  for (let i = 0; i < sortedExisting.length; i++) {
    const before = sortedExisting[i];
    const after = sortedIncoming[i];
    const sameLevel =
      before.isBreak === after.isBreak &&
      before.durationMinutes === after.durationMinutes &&
      (before.isBreak
        ? (before.breakLabel ?? "") === (after.breakLabel ?? "") &&
          !!before.isAddOnBreak === !!after.isAddOnBreak
        : (before.smallBlind ?? 0) === (after.smallBlind ?? 0) &&
          (before.bigBlind ?? 0) === (after.bigBlind ?? 0) &&
          (before.ante ?? 0) === (after.ante ?? 0));

    if (!sameLevel) {
      throw new ValidationError(
        "El torneo ya inició: los niveles existentes no se pueden editar, solo puedes agregar nuevos al final."
      );
    }
  }
}

// Prize structure (paid places + percentage of the pool for each) is only
// editable while the tournament is still a draft: once the clock starts,
// players are being eliminated into specific paid/bubble places and the
// payouts shown on the public screen depend on this list, so rewriting it
// would change what people were already told. Enforced here, not only in the
// UI, so a hand-made HTTP request can't bypass it.
function normalizePrizes(incoming: PrizeInputRow[]): PrizeInputRow[] {
  if (!Array.isArray(incoming)) {
    throw new ValidationError("Los premios no tienen un formato válido.");
  }
  const normalized = incoming.map((p, idx) => {
    const percentage = Number(p?.percentage);
    if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
      throw new ValidationError("El porcentaje de cada lugar debe estar entre 0 y 100.");
    }
    // Places are always renumbered 1..n in list order, so removing a place in
    // the middle never leaves a gap.
    return { position: idx + 1, percentage: Math.round(percentage * 100) / 100 };
  });
  const total = normalized.reduce((sum, p) => sum + p.percentage, 0);
  if (total > 100 + 1e-9) {
    throw new ValidationError("La suma de los porcentajes no puede superar 100%.");
  }
  return normalized;
}

function assertPrizesUnchangedIfStarted(
  existing: { position: number; percentage: number }[],
  incoming: PrizeInputRow[]
) {
  const sortedExisting = [...existing].sort((a, b) => a.position - b.position);
  const sameLength = sortedExisting.length === incoming.length;
  const same =
    sameLength &&
    sortedExisting.every((p, i) => p.position === incoming[i].position && p.percentage === incoming[i].percentage);
  if (!same) {
    throw new ValidationError(
      "El torneo ya inició: los lugares premiados y sus porcentajes ya no se pueden modificar."
    );
  }
}

export async function updateTournamentSettings(
  tournamentId: string,
  adminToken: string,
  patch: Partial<CreateTournamentInput>
) {
  const { tournament, levels: existingLevels, prizes: existingPrizes } = await fetchFull(tournamentId);
  assertAdmin(tournament.adminToken, adminToken);

  const feeFieldsProvided =
    patch.feeMode !== undefined || patch.feeValue !== undefined || patch.feeAppliesToRebuyAddOn !== undefined;

  let normalizedFee: { feeMode: FeeMode; feeValue: number } | undefined;
  if (feeFieldsProvided) {
    const effectiveBuyIn = patch.buyIn !== undefined ? patch.buyIn : tournament.buyIn;
    normalizedFee = normalizeFee(
      patch.feeMode !== undefined ? patch.feeMode : tournament.feeMode,
      patch.feeValue !== undefined ? patch.feeValue : tournament.feeValue,
      effectiveBuyIn
    );

    assertFeeLockedIfStarted(tournament, {
      feeMode: normalizedFee.feeMode,
      feeValue: normalizedFee.feeValue,
      feeAppliesToRebuyAddOn:
        patch.feeAppliesToRebuyAddOn !== undefined
          ? patch.feeAppliesToRebuyAddOn
          : tournament.feeAppliesToRebuyAddOn,
    });
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.name !== undefined) updates.name = patch.name.trim();
  if (patch.language !== undefined) updates.language = patch.language;
  if (patch.currency !== undefined) updates.currency = patch.currency;
  if (patch.buyIn !== undefined) updates.buyIn = patch.buyIn;
  if (patch.startingStack !== undefined) updates.startingStack = patch.startingStack;
  if (patch.allowRebuy !== undefined) updates.allowRebuy = patch.allowRebuy;
  if (patch.rebuyPrice !== undefined) updates.rebuyPrice = patch.rebuyPrice;
  if (patch.rebuyStack !== undefined) updates.rebuyStack = patch.rebuyStack;
  if (patch.maxRebuys !== undefined) updates.maxRebuys = normalizeMaxRebuys(patch.maxRebuys);
  if (patch.allowAddOn !== undefined) updates.allowAddOn = patch.allowAddOn;
  if (patch.addOnPrice !== undefined) updates.addOnPrice = patch.addOnPrice;
  if (patch.addOnStack !== undefined) updates.addOnStack = patch.addOnStack;
  if (patch.allowDealerAddOn !== undefined) updates.allowDealerAddOn = patch.allowDealerAddOn;
  if (patch.dealerAddOnPrice !== undefined) updates.dealerAddOnPrice = patch.dealerAddOnPrice;
  if (patch.dealerAddOnStack !== undefined) updates.dealerAddOnStack = patch.dealerAddOnStack;
  if (patch.expectedPlayers !== undefined) updates.expectedPlayers = patch.expectedPlayers;
  if (patch.expectedRebuys !== undefined) updates.expectedRebuys = patch.expectedRebuys;
  if (patch.expectedAddOns !== undefined) updates.expectedAddOns = patch.expectedAddOns;
  if (patch.expectedDealerAddOns !== undefined) updates.expectedDealerAddOns = patch.expectedDealerAddOns;
  if (normalizedFee) {
    updates.feeMode = normalizedFee.feeMode;
    updates.feeValue = normalizedFee.feeValue;
  }
  if (patch.feeAppliesToRebuyAddOn !== undefined) {
    updates.feeAppliesToRebuyAddOn = patch.feeAppliesToRebuyAddOn;
  }
  if (patch.themeColor !== undefined && isThemeColorId(patch.themeColor)) {
    updates.themeColor = patch.themeColor;
  }
  if (patch.screenLayout !== undefined && isScreenLayoutId(patch.screenLayout)) {
    updates.screenLayout = patch.screenLayout;
  }
  if (patch.logoUrl !== undefined) {
    assertValidLogoUrl(patch.logoUrl);
    updates.logoUrl = patch.logoUrl || null;
  }
  if (patch.narratorEnabled !== undefined) {
    updates.narratorEnabled = !!patch.narratorEnabled;
  }

  // Validate levels and prizes before any write, so a rejected request
  // doesn't leave the other settings half-applied.
  const effectiveAllowAddOn = patch.allowAddOn !== undefined ? patch.allowAddOn : tournament.allowAddOn;
  if (patch.levels) {
    assertValidAddOnBreak(patch.levels);
    if (tournament.status !== "draft") {
      assertLevelsAppendOnly(existingLevels, patch.levels);
    }
    // A mark already saved on a started tournament can't be changed (the levels
    // are frozen), so it must not block appending levels; new marks can't be added.
    const keepsLegacyMark =
      tournament.status !== "draft" && existingLevels.some((l) => l.isAddOnBreak);
    if (!keepsLegacyMark) assertAddOnBreakAllowed(patch.levels, effectiveAllowAddOn);
  }
  // Draft: turning the add-on off drops any Add-on Break mark in the same save.
  const clearAddOnBreakMarks =
    !patch.levels && tournament.status === "draft" && !effectiveAllowAddOn;

  let normalizedPrizes: PrizeInputRow[] | undefined;
  if (patch.prizes) {
    normalizedPrizes = normalizePrizes(patch.prizes);
    if (tournament.status !== "draft") {
      assertPrizesUnchangedIfStarted(existingPrizes, normalizedPrizes);
    }
  }

  await db.update(tournaments).set(updates).where(eq(tournaments.id, tournamentId));

  if (patch.levels) {
    await db.delete(blindLevels).where(eq(blindLevels.tournamentId, tournamentId));
    if (patch.levels.length > 0) {
      await db.insert(blindLevels).values(
        patch.levels.map((lvl) => ({
          tournamentId,
          order: lvl.order,
          isBreak: lvl.isBreak,
          isAddOnBreak: lvl.isBreak && !!lvl.isAddOnBreak,
          smallBlind: lvl.isBreak ? null : lvl.smallBlind ?? null,
          bigBlind: lvl.isBreak ? null : lvl.bigBlind ?? null,
          ante: lvl.isBreak ? null : lvl.ante ?? null,
          durationMinutes: lvl.durationMinutes,
          breakLabel: lvl.isBreak ? lvl.breakLabel ?? "Descanso" : null,
        }))
      );
    }
  }

  if (clearAddOnBreakMarks) {
    await db
      .update(blindLevels)
      .set({ isAddOnBreak: false })
      .where(eq(blindLevels.tournamentId, tournamentId));
  }

  if (normalizedPrizes) {
    await db.delete(prizes).where(eq(prizes.tournamentId, tournamentId));
    if (normalizedPrizes.length > 0) {
      await db.insert(prizes).values(
        normalizedPrizes.map((p) => ({ tournamentId, position: p.position, percentage: p.percentage }))
      );
    }
  }

  if (patch.chipDenominations) {
    await db.delete(chipDenominations).where(eq(chipDenominations.tournamentId, tournamentId));
    if (patch.chipDenominations.length > 0) {
      await db.insert(chipDenominations).values(
        patch.chipDenominations.map((d, idx) => ({
          tournamentId,
          phase: d.phase,
          order: idx,
          value: d.value,
          color: d.color,
          count: d.count,
        }))
      );
    }
  }

  return fetchFull(tournamentId);
}

export type ControlAction = "start" | "pause" | "resume" | "next" | "prev" | "reset" | "seek";

export type ControlPayload = { seekSeconds?: number };

export async function controlTournament(
  tournamentId: string,
  adminToken: string,
  action: ControlAction,
  payload: ControlPayload = {}
) {
  const { tournament, levels } = await tick(tournamentId);
  assertAdmin(tournament.adminToken, adminToken);

  if (levels.length === 0) {
    throw new ValidationError("Define al menos un nivel antes de iniciar el reloj.");
  }

  const now = new Date();
  let update: Partial<typeof tournaments.$inferInsert> = {};

  switch (action) {
    case "start": {
      update = {
        status: "running",
        currentLevelIndex: 0,
        levelEndsAt: new Date(now.getTime() + levels[0].durationMinutes * 60_000),
        remainingSeconds: null,
      };
      break;
    }
    case "pause": {
      if (tournament.status !== "running") break;
      const remaining = tournament.levelEndsAt
        ? Math.max(0, Math.round((tournament.levelEndsAt.getTime() - now.getTime()) / 1000))
        : 0;
      update = { status: "paused", levelEndsAt: null, remainingSeconds: remaining };
      break;
    }
    case "resume": {
      if (tournament.status !== "paused") break;
      const remaining = tournament.remainingSeconds ?? levels[tournament.currentLevelIndex].durationMinutes * 60;
      update = {
        status: "running",
        levelEndsAt: new Date(now.getTime() + remaining * 1000),
        remainingSeconds: null,
      };
      break;
    }
    case "next": {
      const nextIndex = Math.min(tournament.currentLevelIndex + 1, levels.length - 1);
      const finished = tournament.currentLevelIndex + 1 >= levels.length;
      if (finished) {
        update = { status: "finished", currentLevelIndex: levels.length - 1, levelEndsAt: null, remainingSeconds: 0 };
      } else {
        const dur = levels[nextIndex].durationMinutes * 60_000;
        update =
          tournament.status === "paused"
            ? { currentLevelIndex: nextIndex, remainingSeconds: Math.round(dur / 1000) }
            : { currentLevelIndex: nextIndex, status: "running", levelEndsAt: new Date(now.getTime() + dur) };
      }
      break;
    }
    case "prev": {
      const prevIndex = Math.max(tournament.currentLevelIndex - 1, 0);
      const dur = levels[prevIndex].durationMinutes * 60_000;
      update =
        tournament.status === "paused"
          ? { currentLevelIndex: prevIndex, remainingSeconds: Math.round(dur / 1000) }
          : { currentLevelIndex: prevIndex, status: "running", levelEndsAt: new Date(now.getTime() + dur) };
      break;
    }
    case "reset": {
      update = { status: "draft", currentLevelIndex: 0, levelEndsAt: null, remainingSeconds: null };
      break;
    }
    case "seek": {
      if (tournament.status !== "running" && tournament.status !== "paused") break;

      const totalSeconds = levels.reduce((sum, l) => sum + l.durationMinutes * 60, 0);
      if (totalSeconds <= 0) break;

      const target = Math.min(
        Math.max(0, Math.round(payload.seekSeconds ?? 0)),
        Math.max(0, totalSeconds - 1)
      );

      let acc = 0;
      let levelIndex = levels.length - 1;
      let remainingInLevel = 1;
      for (let i = 0; i < levels.length; i++) {
        const durSec = levels[i].durationMinutes * 60;
        if (target < acc + durSec) {
          levelIndex = i;
          remainingInLevel = Math.max(1, acc + durSec - target);
          break;
        }
        acc += durSec;
      }

      update =
        tournament.status === "paused"
          ? { currentLevelIndex: levelIndex, remainingSeconds: remainingInLevel }
          : {
              currentLevelIndex: levelIndex,
              status: "running",
              levelEndsAt: new Date(now.getTime() + remainingInLevel * 1000),
            };
      break;
    }
  }

  await db
    .update(tournaments)
    .set({ ...update, updatedAt: now })
    .where(eq(tournaments.id, tournamentId));

  return fetchFull(tournamentId);
}

export async function addPlayer(
  tournamentId: string,
  adminToken: string,
  data: { name: string; email?: string | null; dealerAddOn?: boolean }
) {
  const { tournament } = await fetchFull(tournamentId);
  assertAdmin(tournament.adminToken, adminToken);
  if (!data.name?.trim()) throw new ValidationError("El nombre del jugador es obligatorio.");

  // The dealer add-on is paid when registering, before the first hand: the
  // extra chips are simply part of the player's starting stack.
  const wantsDealerAddOn = !!data.dealerAddOn;
  if (wantsDealerAddOn) assertDealerAddOnEnabled(tournament);

  const [player] = await db
    .insert(players)
    .values({
      tournamentId,
      name: data.name.trim(),
      email: data.email?.trim() || null,
      inviteToken: generateToken(12),
      status: "active",
      chipCount: tournament.startingStack + (wantsDealerAddOn ? dealerAddOnChips(tournament) : 0),
      dealerAddOn: wantsDealerAddOn,
    })
    .returning();

  return player;
}

export type PlayerPatch = {
  chipCount?: number | null;
  eliminate?: boolean;
  finishPosition?: number | null;
  reactivate?: boolean;
  rebuy?: boolean;
  addOn?: boolean;
  dealerAddOn?: boolean;
  clearRebuyRequest?: boolean;
};

// Each player can buy at most ONE add-on, and at most `maxRebuys` rebuys when
// the organizer set a limit (null = unlimited). Checked here so the rule holds
// no matter which client sends the request.
const MAX_ADDONS_PER_PLAYER = 1;

function assertCanRebuy(
  tournament: { allowRebuy: boolean; maxRebuys: number | null },
  player: { rebuysCount: number | null },
  windows: EntryWindows
) {
  if (!tournament.allowRebuy) {
    throw new ValidationError("Las recompras no están habilitadas en este torneo.");
  }
  if (!windows.rebuyOpen) {
    throw new ValidationError(
      "El periodo de rebuys terminó: solo se permiten antes de que empiece el Add-on Break."
    );
  }
  if (tournament.maxRebuys != null && (player.rebuysCount ?? 0) >= tournament.maxRebuys) {
    throw new ValidationError(
      `Este jugador ya alcanzó el máximo de recompras permitidas (${tournament.maxRebuys}).`
    );
  }
}

function assertCanAddOn(
  tournament: { allowAddOn: boolean },
  player: { addOnsCount: number | null },
  windows: EntryWindows
) {
  if (!tournament.allowAddOn) {
    throw new ValidationError("El add-on no está habilitado en este torneo.");
  }
  if (!windows.addOnOpen) {
    throw new ValidationError(
      windows.addOnPhase === "closed"
        ? "El Add-on Break ya terminó: el add-on ya no está disponible."
        : "El add-on solo se puede comprar durante el Add-on Break."
    );
  }
  if ((player.addOnsCount ?? 0) >= MAX_ADDONS_PER_PLAYER) {
    throw new ValidationError("Este jugador ya compró su add-on (solo se permite uno por jugador).");
  }
}

// Dealer add-on: optional low-cost payment made at registration (before the
// first hand) for an extra chip package; the money is a tip for the dealers.
// Unlike the regular add-on it doesn't depend on "Allow add-on", the clock or
// the Add-on Break. One per player. On an existing player it can only be added
// while the tournament hasn't started (once the clock runs, hands are dealt);
// a late registrant takes it when they are added (see addPlayer).
function assertDealerAddOnEnabled(tournament: { allowDealerAddOn: boolean }) {
  if (!tournament.allowDealerAddOn) {
    throw new ValidationError("El dealer add-on no está habilitado en este torneo.");
  }
}

function dealerAddOnChips(tournament: { dealerAddOnStack: number | null; startingStack: number }) {
  return tournament.dealerAddOnStack ?? tournament.startingStack;
}

function assertCanDealerAddOn(
  tournament: { allowDealerAddOn: boolean; status: string },
  player: { dealerAddOn: boolean }
) {
  assertDealerAddOnEnabled(tournament);
  if (tournament.status !== "draft") {
    throw new ValidationError(
      "El dealer add-on se paga al inscribirse, antes de la primera mano: ya no está disponible porque el torneo inició."
    );
  }
  if (player.dealerAddOn) {
    throw new ValidationError("Este jugador ya pagó su dealer add-on (solo se permite uno por jugador).");
  }
}

function normalizeMaxRebuys(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isInteger(value) || value < 0) {
    throw new ValidationError("El máximo de recompras debe ser un número entero de 0 o más.");
  }
  return value;
}

export async function updatePlayer(
  tournamentId: string,
  playerId: string,
  adminToken: string,
  patch: PlayerPatch
) {
  // tick() so the current level is up to date: whether rebuys/add-ons are open
  // depends on which level the (server-authoritative) clock is on right now.
  const { tournament, levels } = await tick(tournamentId);
  assertAdmin(tournament.adminToken, adminToken);
  const windows = getEntryWindows(tournament, levels, tournament.allowAddOn);

  const player = await db.query.players.findFirst({
    where: and(eq(players.id, playerId), eq(players.tournamentId, tournamentId)),
  });
  if (!player) throw new NotFoundError("Jugador no encontrado.");

  const updates: Record<string, unknown> = {};

  if (patch.rebuy) assertCanRebuy(tournament, player, windows);
  if (patch.addOn) assertCanAddOn(tournament, player, windows);
  if (patch.dealerAddOn) assertCanDealerAddOn(tournament, player);

  if (patch.chipCount !== undefined) updates.chipCount = patch.chipCount;
  if (patch.eliminate) {
    updates.status = "eliminated";
    updates.eliminatedAt = new Date();
    if (patch.finishPosition != null) updates.finishPosition = patch.finishPosition;
  }
  if (patch.reactivate) {
    updates.status = "active";
    updates.eliminatedAt = null;
    updates.finishPosition = null;
  }
  if (patch.rebuy) {
    updates.rebuysCount = (player.rebuysCount ?? 0) + 1;
    updates.chipCount = (player.chipCount ?? 0) + (tournament.rebuyStack ?? tournament.startingStack);
    updates.status = "active";
    updates.requestedRebuy = false;
  }
  if (patch.addOn) {
    updates.addOnsCount = (player.addOnsCount ?? 0) + 1;
    updates.chipCount = (player.chipCount ?? 0) + (tournament.addOnStack ?? tournament.startingStack);
  }
  if (patch.dealerAddOn) {
    updates.dealerAddOn = true;
    updates.chipCount = (player.chipCount ?? 0) + dealerAddOnChips(tournament);
  }
  if (patch.clearRebuyRequest) updates.requestedRebuy = false;

  // The limits are also part of the UPDATE's WHERE clause, so two requests
  // racing each other (e.g. a double click on "Log add-on") can't both get
  // through: the second one matches no row and is rejected.
  const guards = [eq(players.id, playerId)];
  if (patch.addOn) guards.push(lt(players.addOnsCount, MAX_ADDONS_PER_PLAYER));
  if (patch.rebuy && tournament.maxRebuys != null) guards.push(lt(players.rebuysCount, tournament.maxRebuys));
  if (patch.dealerAddOn) guards.push(eq(players.dealerAddOn, false));
  const updated = await db.update(players).set(updates).where(and(...guards)).returning({ id: players.id });
  if (updated.length === 0) {
    throw new ValidationError(
      patch.addOn
        ? "Este jugador ya compró su add-on (solo se permite uno por jugador)."
        : patch.dealerAddOn
          ? "Este jugador ya pagó su dealer add-on (solo se permite uno por jugador)."
          : "Este jugador ya alcanzó el máximo de recompras permitidas."
    );
  }

  // The runner-up (2nd place) busting out means only the winner is left
  // active — there's no one left to compete against, so the tournament is
  // over right then. Freeze the clock and mark it finished automatically so
  // the public display can show the winner celebration with certainty.
  if (patch.eliminate && patch.finishPosition === 2) {
    await db
      .update(tournaments)
      .set({ status: "finished", levelEndsAt: null, remainingSeconds: 0, updatedAt: new Date() })
      .where(eq(tournaments.id, tournamentId));
  }

  return db.query.players.findFirst({ where: eq(players.id, playerId) });
}

export async function removePlayer(tournamentId: string, playerId: string, adminToken: string) {
  const { tournament } = await fetchFull(tournamentId);
  assertAdmin(tournament.adminToken, adminToken);
  await db.delete(players).where(and(eq(players.id, playerId), eq(players.tournamentId, tournamentId)));
}

export async function getPlayerByToken(token: string) {
  const player = await db.query.players.findFirst({ where: eq(players.inviteToken, token) });
  if (!player) throw new NotFoundError("Invitación no encontrada.");

  if (!player.joinedAt) {
    await db.update(players).set({ joinedAt: new Date() }).where(eq(players.id, player.id));
    player.joinedAt = new Date();
  }

  const full = await tick(player.tournamentId);
  return { player, ...full };
}

export async function requestRebuy(token: string) {
  const player = await db.query.players.findFirst({ where: eq(players.inviteToken, token) });
  if (!player) throw new NotFoundError("Invitación no encontrada.");
  const { tournament, levels } = await tick(player.tournamentId);
  assertCanRebuy(tournament, player, getEntryWindows(tournament, levels, tournament.allowAddOn));
  await db.update(players).set({ requestedRebuy: true }).where(eq(players.id, player.id));
}
