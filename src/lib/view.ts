import { blindLevels, chipDenominations, players, prizes, tournaments } from "@/db/schema";
import {
  computePrizePayouts,
  computePrizePool,
  secondsRemaining,
} from "./tournament-logic";
import type { FeeMode } from "./organizer-fee";

type Tournament = typeof tournaments.$inferSelect;
type Level = typeof blindLevels.$inferSelect;
type Player = typeof players.$inferSelect;
type Prize = typeof prizes.$inferSelect;
type ChipDenomination = typeof chipDenominations.$inferSelect;

export function serializeTournament(params: {
  tournament: Tournament;
  levels: Level[];
  players: Player[];
  prizes: Prize[];
  chipDenominations?: ChipDenomination[];
  isAdmin: boolean;
  origin: string;
  appLogoUrl?: string | null;
}) {
  const {
    tournament,
    levels,
    players: playerRows,
    prizes: prizeRows,
    chipDenominations: chipDenominationRows = [],
    isAdmin,
    origin,
    appLogoUrl,
  } = params;
  const now = new Date();

  const entriesCount = playerRows.length;
  const totalRebuys = playerRows.reduce((sum, p) => sum + (p.rebuysCount ?? 0), 0);
  const totalAddOns = playerRows.reduce((sum, p) => sum + (p.addOnsCount ?? 0), 0);
  // Dealer add-ons are a tip for the dealers: counted apart, never in the pool.
  const totalDealerAddOns = playerRows.filter((p) => p.dealerAddOn).length;

  const { grossPool, feeTotal, netPool } = computePrizePool({
    entriesCount,
    buyIn: tournament.buyIn,
    totalRebuys,
    rebuyPrice: tournament.rebuyPrice,
    totalAddOns,
    addOnPrice: tournament.addOnPrice,
    feeMode: tournament.feeMode as FeeMode,
    feeValue: tournament.feeValue,
    feeAppliesToRebuyAddOn: tournament.feeAppliesToRebuyAddOn,
  });

  const payouts = computePrizePayouts(
    netPool,
    prizeRows.map((p) => ({ position: p.position, percentage: p.percentage }))
  );

  const remaining = secondsRemaining(
    {
      status: tournament.status,
      currentLevelIndex: tournament.currentLevelIndex,
      levelEndsAt: tournament.levelEndsAt,
      remainingSeconds: tournament.remainingSeconds,
    },
    now
  );

  const activeCount = playerRows.filter((p) => p.status === "active").length;
  const totalChips = playerRows
    .filter((p) => p.status === "active")
    .reduce((sum, p) => sum + (p.chipCount ?? 0), 0);
  const averageStack = activeCount > 0 ? Math.round(totalChips / activeCount) : 0;

  return {
    id: tournament.id,
    name: tournament.name,
    language: tournament.language,
    currency: tournament.currency,
    buyIn: tournament.buyIn,
    startingStack: tournament.startingStack,
    allowRebuy: tournament.allowRebuy,
    rebuyPrice: tournament.rebuyPrice,
    rebuyStack: tournament.rebuyStack,
    maxRebuys: tournament.maxRebuys,
    allowAddOn: tournament.allowAddOn,
    addOnPrice: tournament.addOnPrice,
    addOnStack: tournament.addOnStack,
    status: tournament.status,
    currentLevelIndex: tournament.currentLevelIndex,
    themeColor: tournament.themeColor,
    screenLayout: tournament.screenLayout,
    narratorEnabled: tournament.narratorEnabled,
    tournamentLogoUrl: tournament.logoUrl ?? null,
    appLogoUrl: appLogoUrl ?? null,
    remainingSeconds: remaining,
    serverTime: now.toISOString(),
    isAdmin,
    adminToken: isAdmin ? tournament.adminToken : undefined,
    displayUrl: `${origin}/tournaments/${tournament.id}/display`,
    adminUrl: isAdmin ? `${origin}/tournaments/${tournament.id}/admin?admin=${tournament.adminToken}` : undefined,
    levels: levels.map((l) => ({
      id: l.id,
      order: l.order,
      isBreak: l.isBreak,
      isAddOnBreak: l.isAddOnBreak,
      smallBlind: l.smallBlind,
      bigBlind: l.bigBlind,
      ante: l.ante,
      durationMinutes: l.durationMinutes,
      breakLabel: l.breakLabel,
    })),
    prizePool: Math.round(netPool * 100) / 100,
    payouts,
    stats: { entriesCount, activeCount, averageStack, totalRebuys, totalAddOns },
    allowDealerAddOn: tournament.allowDealerAddOn,
    ...(isAdmin
      ? {
          organizerFee: {
            mode: tournament.feeMode as FeeMode,
            value: tournament.feeValue,
            appliesToRebuyAddOn: tournament.feeAppliesToRebuyAddOn,
            grossPool: Math.round(grossPool * 100) / 100,
            totalRetained: Math.round(feeTotal * 100) / 100,
          },
          // El costo del dealer add-on es una propina para los dealers y nunca
          // se contabiliza en el premio final (ver computePrizePool arriba).
          chipPlan: {
            expectedPlayers: tournament.expectedPlayers,
            expectedRebuys: tournament.expectedRebuys,
            expectedAddOns: tournament.expectedAddOns,
            expectedDealerAddOns: tournament.expectedDealerAddOns,
            allowDealerAddOn: tournament.allowDealerAddOn,
            totalDealerAddOns,
            dealerTipsTotal: Math.round(totalDealerAddOns * (tournament.dealerAddOnPrice ?? 0) * 100) / 100,
            dealerAddOnPrice: tournament.dealerAddOnPrice,
            dealerAddOnStack: tournament.dealerAddOnStack,
            denominations: chipDenominationRows.map((d) => ({
              id: d.id,
              phase: d.phase,
              order: d.order,
              value: d.value,
              color: d.color,
              count: d.count,
            })),
          },
        }
      : {}),
    players: playerRows
      .slice()
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "active" ? -1 : 1;
        if (a.status === "active") return (b.chipCount ?? 0) - (a.chipCount ?? 0);
        return (a.finishPosition ?? 999) - (b.finishPosition ?? 999);
      })
      .map((p) => ({
        id: p.id,
        name: p.name,
        status: p.status,
        chipCount: p.chipCount,
        rebuysCount: p.rebuysCount,
        addOnsCount: p.addOnsCount,
        dealerAddOn: p.dealerAddOn,
        finishPosition: p.finishPosition,
        joined: !!p.joinedAt,
        requestedRebuy: p.requestedRebuy,
        ...(isAdmin
          ? {
              email: p.email,
              inviteToken: p.inviteToken,
              inviteUrl: `${origin}/join/${p.inviteToken}`,
            }
          : {}),
      })),
  };
}

export type SerializedTournament = ReturnType<typeof serializeTournament>;
