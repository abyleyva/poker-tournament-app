"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { useI18n, type DictKey } from "@/lib/i18n";
import { useTournamentPoll } from "@/lib/use-tournament-poll";
import { formatClock, formatCurrency, formatDurationHuman, isBubblePhase, secondsUntilNextBreak } from "@/lib/tournament-logic";
import { saveLocalTournament } from "@/lib/local-tournaments";
import { TournamentTimeline } from "@/components/tournament-timeline";
import { THEME_COLOR_IDS, THEME_COLORS, themeVars, type ThemeColorId } from "@/lib/theme";
import { SCREEN_LAYOUT_IDS, DEFAULT_SCREEN_LAYOUT, type ScreenLayoutId } from "@/lib/screen-layout";
import { LogoUploadField } from "@/components/logo-upload-field";
import { BubbleBanner } from "@/components/bubble-banner";
import { ChipColorPicker } from "@/components/chip-color-picker";
import { PokerChipIcon } from "@/components/poker-chip-icon";
import { chipColorLabel } from "@/lib/chip-colors";
import { canMoveBreak, canToggleAddOnBreak, moveBreak, setAddOnBreak } from "@/lib/level-order";
import { getEntryWindows } from "@/lib/entry-rules";
import { useNarrator } from "@/lib/use-narrator";

export default function AdminPage() {
  return (
    <Suspense fallback={<div className="p-8 text-neutral-400">...</div>}>
      <AdminPageInner />
    </Suspense>
  );
}

function useLiveCountdown(remainingSeconds: number, isRunning: boolean) {
  const [display, setDisplay] = useState(remainingSeconds);
  useEffect(() => setDisplay(remainingSeconds), [remainingSeconds]);
  useEffect(() => {
    if (!isRunning) return;
    const id = setInterval(() => setDisplay((d) => Math.max(0, d - 1)), 1000);
    return () => clearInterval(id);
  }, [isRunning]);
  return display;
}

function CopyButton({ value, label, copiedLabel }: { value: string; label: string; copiedLabel: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
        } catch {
          // ignore
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:border-accent-500 transition-colors shrink-0"
    >
      {copied ? copiedLabel : label}
    </button>
  );
}

function AdminPageInner() {
  const { t, lang } = useI18n();
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const adminToken = searchParams.get("admin") ?? "";
  const id = params.id;

  const { data, error, loading, setData } = useTournamentPoll<any>(
    id ? `/api/tournaments/${id}?admin=${adminToken}` : null,
    2500
  );

  const [tab, setTab] = useState<"clock" | "players" | "prizes" | "levels" | "chips" | "settings">("clock");

  useEffect(() => {
    if (data?.isAdmin && data?.name) {
      saveLocalTournament({ id, name: data.name, adminToken, createdAt: new Date().toISOString() });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.name]);

  useNarrator(data);

  async function control(action: string, extra?: Record<string, unknown>) {
    const res = await fetch(`/api/tournaments/${id}/control`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ adminToken, action, ...extra }),
    });
    const json = await res.json();
    if (res.ok) setData(json);
    else alert(json.error);
  }

  if (loading && !data) return <div className="p-10 text-neutral-400">{t("common_loading")}</div>;
  if (error && !data)
    return <div className="p-10 text-red-400">{t("common_error")}: {error}</div>;
  if (!data) return null;

  if (!data.isAdmin) {
    return <div className="p-10 text-red-400">Token de administrador inválido.</div>;
  }

  const currentLevel = data.levels[data.currentLevelIndex];
  const nextLevel = data.levels[data.currentLevelIndex + 1];
  const bubblePhase = isBubblePhase(data.payouts?.length ?? 0, data.stats.activeCount, data.status);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8" style={themeVars(data.themeColor)}>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h1 className="text-2xl font-bold text-white">{data.name}</h1>
        <span className="rounded-full bg-neutral-800 px-3 py-1 text-xs font-medium text-neutral-300">
          {t(`clock_status_${data.status}` as any)}
        </span>
      </div>

      {bubblePhase && (
        <div className="mb-6 overflow-hidden rounded-xl">
          <BubbleBanner />
        </div>
      )}

      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs text-neutral-500">{t("admin_share_display")}</p>
            <p className="truncate text-sm text-neutral-200">{data.displayUrl}</p>
          </div>
          <CopyButton value={data.displayUrl} label={t("admin_copy")} copiedLabel={t("admin_copied")} />
        </div>
        <div className="rounded-xl border border-amber-800/50 bg-amber-900/10 p-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs text-amber-500/80">{t("admin_share_admin")}</p>
            <p className="truncate text-sm text-neutral-200">{data.adminUrl}</p>
          </div>
          <CopyButton value={data.adminUrl} label={t("admin_copy")} copiedLabel={t("admin_copied")} />
        </div>
      </div>

      <div className="flex gap-2 border-b border-neutral-800 mb-6">
        {(["clock", "players", "prizes", "levels", "chips", "settings"] as const).map((tabKey) => (
          <button
            key={tabKey}
            onClick={() => setTab(tabKey)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              tab === tabKey
                ? "border-accent-500 text-white"
                : "border-transparent text-neutral-400 hover:text-white"
            }`}
          >
            {t(`admin_tab_${tabKey}` as any)}
          </button>
        ))}
      </div>

      {tab === "clock" && (
        <ClockTab data={data} currentLevel={currentLevel} nextLevel={nextLevel} onControl={control} />
      )}
      {tab === "players" && <PlayersTab data={data} id={id} adminToken={adminToken} setData={setData} />}
      {tab === "prizes" && <PrizesTab data={data} id={id} adminToken={adminToken} setData={setData} />}
      {tab === "levels" && <LevelsTab data={data} id={id} adminToken={adminToken} setData={setData} />}
      {tab === "chips" && <ChipsSummaryTab data={data} id={id} adminToken={adminToken} setData={setData} />}
      {tab === "settings" && <SettingsTab data={data} id={id} adminToken={adminToken} setData={setData} />}
    </div>
  );
}

function ClockTab({ data, currentLevel, nextLevel, onControl }: any) {
  const { t } = useI18n();
  const isRunning = data.status === "running";
  const isPaused = data.status === "paused";
  const canSeek = isRunning || isPaused;
  const display = useLiveCountdown(data.remainingSeconds, isRunning);
  const isLowTime = isRunning && display <= 30;
  const secondsToBreak = secondsUntilNextBreak(data.levels, data.currentLevelIndex, display);
  // Human-facing level number: counts only blind levels (breaks aren't numbered),
  // matching the numbering shown on the public clock display.
  const levelNumber =
    currentLevel && !currentLevel.isBreak
      ? 1 + data.levels.slice(0, data.currentLevelIndex).filter((l: any) => !l.isBreak).length
      : null;

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-8 text-center">
        {data.status === "finished" ? (
          <p className="text-2xl font-bold text-accent-400">{t("clock_status_finished")}</p>
        ) : !currentLevel ? (
          <p className="text-neutral-400">{t("clock_no_levels")}</p>
        ) : (
          <>
            <p className="text-sm uppercase tracking-wide text-neutral-500 mb-2">
              {currentLevel.isBreak ? currentLevel.breakLabel : t("display_level_label", { n: levelNumber })}
            </p>
            <p className={`text-6xl font-mono font-bold ${isLowTime ? "clock-warning text-red-400" : "text-white"}`}>
              {formatClock(display)}
            </p>
            {!currentLevel.isBreak && (
              <p className="mt-4 text-2xl text-accent-400 font-semibold">
                {currentLevel.smallBlind}/{currentLevel.bigBlind}
                {currentLevel.ante ? ` (${t("clock_ante")} ${currentLevel.ante})` : ""}
              </p>
            )}
            {nextLevel && (
              <p className="mt-2 text-sm text-neutral-500">
                {t("clock_next_level")}:{" "}
                {nextLevel.isBreak
                  ? nextLevel.breakLabel
                  : `${nextLevel.smallBlind}/${nextLevel.bigBlind}${nextLevel.ante ? ` (${t("clock_ante")} ${nextLevel.ante})` : ""}`}
              </p>
            )}

            {canSeek && (
              <div className="mt-6">
                <TournamentTimeline
                  levels={data.levels}
                  currentLevelIndex={data.currentLevelIndex}
                  remainingSeconds={display}
                  interactive
                  onSeek={(seconds) => onControl("seek", { seekSeconds: seconds })}
                />
                <p className="mt-2 text-xs text-neutral-500">
                  {t("clock_timeline_hint")} ·{" "}
                  {currentLevel.isBreak
                    ? t("clock_on_break")
                    : secondsToBreak == null
                    ? t("clock_no_more_breaks")
                    : t("clock_next_break_in", { n: Math.max(1, Math.ceil(secondsToBreak / 60)) })}
                </p>
              </div>
            )}
          </>
        )}
      </div>

      <div className="flex flex-wrap gap-2 justify-center">
        {data.status === "draft" && (
          <button onClick={() => onControl("start")} className="rounded-xl bg-accent-600 px-5 py-2.5 font-semibold text-white hover:bg-accent-500">
            {t("clock_start")}
          </button>
        )}
        {data.status === "running" && (
          <button onClick={() => onControl("pause")} className="rounded-xl bg-amber-600 px-5 py-2.5 font-semibold text-white hover:bg-amber-500">
            {t("clock_pause")}
          </button>
        )}
        {data.status === "paused" && (
          <button onClick={() => onControl("resume")} className="rounded-xl bg-accent-600 px-5 py-2.5 font-semibold text-white hover:bg-accent-500">
            {t("clock_resume")}
          </button>
        )}
        {(data.status === "running" || data.status === "paused") && (
          <>
            <button onClick={() => onControl("prev")} className="rounded-xl border border-neutral-700 px-5 py-2.5 font-medium text-neutral-200 hover:border-neutral-500">
              {t("clock_prev")}
            </button>
            <button onClick={() => onControl("next")} className="rounded-xl border border-neutral-700 px-5 py-2.5 font-medium text-neutral-200 hover:border-neutral-500">
              {t("clock_next")}
            </button>
          </>
        )}
        {data.status !== "draft" && (
          <button
            onClick={() => {
              if (confirm("¿Reiniciar el reloj del torneo? / Reset the tournament clock?")) onControl("reset");
            }}
            className="rounded-xl border border-red-800 px-5 py-2.5 font-medium text-red-400 hover:border-red-600"
          >
            {t("clock_reset")}
          </button>
        )}
      </div>

      <div className="grid grid-cols-3 gap-3 text-center">
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
          <p className="text-2xl font-bold text-white">{data.stats.activeCount}</p>
          <p className="text-xs text-neutral-500">{t("clock_players_left")}</p>
        </div>
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
          <p className="text-2xl font-bold text-white">{data.stats.averageStack.toLocaleString()}</p>
          <p className="text-xs text-neutral-500">{t("clock_avg_stack")}</p>
        </div>
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
          <p className="text-2xl font-bold text-white">{formatCurrency(data.prizePool, data.currency, "es-MX")}</p>
          <p className="text-xs text-neutral-500">{t("clock_prize_pool")}</p>
        </div>
      </div>
    </div>
  );
}

function PlayersTab({ data, id, adminToken, setData }: any) {
  const { t } = useI18n();
  // Whether rebuys / the add-on can be bought right now (driven by the
  // Add-on Break and where the clock is). Enforced by the server as well.
  const windows = getEntryWindows(
    { status: data.status, currentLevelIndex: data.currentLevelIndex },
    data.levels,
    data.allowAddOn
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [dealerAddOn, setDealerAddOn] = useState(false);
  const [busy, setBusy] = useState(false);
  // Dealer add-on: paid at registration (before the first hand) for extra
  // chips; the money is a tip for the dealers, never part of the prize pool.
  const dealerChips = (data.chipPlan?.dealerAddOnStack ?? data.startingStack ?? 0).toLocaleString();
  const dealerPrice = formatCurrency(data.chipPlan?.dealerAddOnPrice ?? 0, data.currency, "es-MX");

  async function addPlayer(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    const res = await fetch(`/api/tournaments/${id}/players`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ adminToken, name, email, dealerAddOn: data.allowDealerAddOn && dealerAddOn }),
    });
    const json = await res.json();
    setBusy(false);
    if (res.ok) {
      setData(json);
      setName("");
      setEmail("");
      setDealerAddOn(false);
    } else alert(json.error);
  }

  async function patchPlayer(playerId: string, patch: any) {
    const res = await fetch(`/api/tournaments/${id}/players/${playerId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ adminToken, ...patch }),
    });
    const json = await res.json();
    if (res.ok) setData(json);
    else alert(json.error);
  }

  async function removePlayer(playerId: string) {
    if (!confirm("¿Quitar a este jugador? / Remove this player?")) return;
    const res = await fetch(`/api/tournaments/${id}/players/${playerId}?adminToken=${adminToken}`, {
      method: "DELETE",
    });
    const json = await res.json();
    if (res.ok) setData(json);
    else alert(json.error);
  }

  const inputClass = "w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-white text-sm focus:border-accent-500 focus:outline-none";

  return (
    <div className="space-y-6">
      <form onSubmit={addPlayer} className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-5">
        <h3 className="font-semibold text-white mb-3">{t("players_add_title")}</h3>
        <div className="grid gap-3 sm:grid-cols-[2fr_2fr_auto]">
          <input className={inputClass} placeholder={t("players_name")} value={name} onChange={(e) => setName(e.target.value)} />
          <input className={inputClass} placeholder={t("players_email")} value={email} onChange={(e) => setEmail(e.target.value)} />
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white hover:bg-accent-500 disabled:opacity-50"
          >
            {t("players_add_cta")}
          </button>
        </div>
        {data.allowDealerAddOn && (
          <label className="mt-3 flex items-center gap-2 text-xs text-neutral-300">
            <input type="checkbox" checked={dealerAddOn} onChange={(e) => setDealerAddOn(e.target.checked)} />
            {t("players_dealer_addon_option", { chips: dealerChips, price: dealerPrice })}
          </label>
        )}
      </form>

      {data.allowDealerAddOn && data.chipPlan && (
        <p className="rounded-xl border border-neutral-800 px-4 py-2 text-xs text-neutral-400">
          {t("players_dealer_addon_summary", {
            count: data.chipPlan.totalDealerAddOns,
            total: formatCurrency(data.chipPlan.dealerTipsTotal, data.currency, "es-MX"),
          })}
        </p>
      )}

      {windows.addOnBreakIndex !== null && (
        <p
          className={`rounded-xl border px-4 py-2 text-xs ${
            windows.addOnPhase === "open"
              ? "border-accent-500/50 bg-accent-500/10 text-accent-300"
              : "border-neutral-800 text-neutral-400"
          }`}
        >
          {windows.addOnPhase === "open"
            ? t("players_windows_hint_open")
            : windows.addOnPhase === "closed"
              ? t("players_windows_hint_closed")
              : t("players_windows_hint_upcoming")}
        </p>
      )}

      {data.players.length === 0 ? (
        <p className="text-neutral-500">{t("players_none")}</p>
      ) : (
        <div className="space-y-3">
          {data.players.map((p: any) => (
            <div key={p.id} className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-white">{p.name}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${
                      p.status === "active" ? "bg-accent-900/50 text-accent-300" : "bg-neutral-800 text-neutral-400"
                    }`}
                  >
                    {p.status === "active" ? t("players_status_active") : t("players_status_eliminated")}
                  </span>
                  {p.dealerAddOn && (
                    <span className="rounded-full bg-sky-900/50 px-2 py-0.5 text-xs text-sky-300">
                      {t("players_dealer_addon_done")}
                    </span>
                  )}
                  {p.requestedRebuy && (
                    <span className="rounded-full bg-amber-900/50 px-2 py-0.5 text-xs text-amber-300">
                      {t("players_requested_rebuy")}
                    </span>
                  )}
                  <span className="text-xs text-neutral-500">{p.joined ? t("players_joined") : t("players_not_joined")}</span>
                </div>
                <button onClick={() => removePlayer(p.id)} className="text-xs text-neutral-500 hover:text-red-400">
                  {t("players_remove")}
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 mb-3">
                <div className="flex items-center gap-2 text-sm text-neutral-300">
                  <span className="text-neutral-500">{t("players_chip_count")}:</span>
                  <input
                    type="number"
                    // The field is uncontrolled (saves on blur), so it is keyed by the
                    // stored chip count: when a rebuy/add-on or another edit changes it
                    // on the server, the input remounts and shows the new value.
                    key={`${p.id}-${p.chipCount ?? 0}`}
                    defaultValue={p.chipCount ?? 0}
                    onBlur={(e) => patchPlayer(p.id, { chipCount: Number(e.target.value) })}
                    className="w-28 rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1 text-white"
                  />
                </div>
                <div className="text-sm text-neutral-400">
                  {t("players_rebuys")}: {p.rebuysCount}
                  {data.allowRebuy && data.maxRebuys != null ? `/${data.maxRebuys}` : ""} · {t("players_addons")}:{" "}
                  {p.addOnsCount}
                  {data.allowAddOn ? "/1" : ""}
                  {p.finishPosition ? ` · ${t("players_finish_position")}: ${p.finishPosition}` : ""}
                </div>
              </div>

              {p.inviteUrl && (
                <div className="mb-3 flex items-center gap-2">
                  <span className="text-xs text-neutral-500 shrink-0">{t("players_invite_link")}:</span>
                  <span className="truncate text-xs text-neutral-300">{p.inviteUrl}</span>
                  <CopyButton value={p.inviteUrl} label={t("admin_copy")} copiedLabel={t("admin_copied")} />
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {data.allowRebuy && p.status === "active" && (
                  <button
                    onClick={() => patchPlayer(p.id, { rebuy: true })}
                    disabled={(data.maxRebuys != null && p.rebuysCount >= data.maxRebuys) || !windows.rebuyOpen}
                    className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-200 hover:border-accent-500 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-neutral-700"
                  >
                    {data.maxRebuys != null && p.rebuysCount >= data.maxRebuys
                      ? t("players_rebuy_limit_reached")
                      : !windows.rebuyOpen
                        ? t("players_rebuy_closed")
                        : t("players_rebuy_cta")}
                  </button>
                )}
                {data.allowAddOn && p.status === "active" && (
                  <button
                    onClick={() => patchPlayer(p.id, { addOn: true })}
                    disabled={p.addOnsCount >= 1 || !windows.addOnOpen}
                    className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-200 hover:border-accent-500 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-neutral-700"
                  >
                    {p.addOnsCount >= 1
                      ? t("players_addon_done")
                      : windows.addOnPhase === "upcoming"
                        ? t("players_addon_upcoming")
                        : windows.addOnPhase === "closed"
                          ? t("players_addon_closed")
                          : t("players_addon_cta")}
                  </button>
                )}
                {data.allowDealerAddOn && p.status === "active" && !p.dealerAddOn && (
                  <button
                    onClick={() => patchPlayer(p.id, { dealerAddOn: true })}
                    disabled={data.status !== "draft"}
                    className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-200 hover:border-accent-500 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-neutral-700"
                  >
                    {data.status !== "draft"
                      ? t("players_dealer_addon_started")
                      : t("players_dealer_addon_cta", { chips: dealerChips })}
                  </button>
                )}
                {p.status === "active" ? (
                  <button
                    onClick={() => {
                      // Finish position is assigned automatically from how many
                      // players are still active right now: the one being
                      // eliminated is necessarily the worst-placed of that
                      // group, so they take that exact number (e.g. eliminating
                      // someone when 5 players are active makes them 5th).
                      // Counting down this way naturally lands on 2 (runner-up)
                      // for the second-to-last elimination, which is what
                      // triggers the automatic "tournament finished" state.
                      patchPlayer(p.id, { eliminate: true, finishPosition: data.stats.activeCount });
                    }}
                    className="rounded-lg border border-red-800 px-3 py-1.5 text-xs text-red-400 hover:border-red-600"
                  >
                    {t("players_eliminate")}
                  </button>
                ) : (
                  <button
                    onClick={() => patchPlayer(p.id, { reactivate: true })}
                    className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-200 hover:border-accent-500"
                  >
                    {t("players_reactivate")}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PrizesTab({ data, id, adminToken, setData }: any) {
  const { t } = useI18n();
  // Paid places and their percentages can only be rewritten before the
  // tournament starts (the server enforces the same rule).
  const editable = data.status === "draft";

  type PrizeEditRow = { key: string; percentage: number | "" };
  const [rows, setRows] = useState<PrizeEditRow[]>(() =>
    data.payouts.map((p: { percentage: number }, idx: number) => ({ key: `existing-${idx}`, percentage: p.percentage }))
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const newKeyRef = useRef(0);

  const totalPct = useMemo(
    () => rows.reduce((sum, r) => sum + (typeof r.percentage === "number" ? r.percentage : 0), 0),
    [rows]
  );
  const roundedTotal = Math.round(totalPct * 100) / 100;
  const overLimit = roundedTotal > 100;

  function addRow() {
    newKeyRef.current += 1;
    setRows((prev) => [...prev, { key: `new-${newKeyRef.current}`, percentage: 0 }]);
  }
  function updateRow(key: string, percentage: number | "") {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, percentage } : r)));
  }
  function removeRow(key: string) {
    setRows((prev) => prev.filter((r) => r.key !== key));
  }

  async function savePrizes() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/tournaments/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adminToken,
          prizes: rows.map((r, idx) => ({ position: idx + 1, percentage: Number(r.percentage) || 0 })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t("wizard_error_generic"));
      setData(json);
      setRows(
        json.payouts.map((p: { percentage: number }, idx: number) => ({ key: `existing-${idx}`, percentage: p.percentage }))
      );
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }
  const fee = data.organizerFee;
  const hasFee = fee && fee.mode !== "none" && fee.totalRetained > 0;
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-5">
        {hasFee ? (
          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <p className="text-sm text-neutral-400">{t("prizes_gross_pool")}</p>
              <p className="text-lg font-medium text-neutral-300">
                {formatCurrency(fee.grossPool, data.currency, "es-MX")}
              </p>
            </div>
            <div className="flex items-baseline justify-between">
              <p className="text-sm text-neutral-400">
                {t("prizes_fee_retained")}
                {fee.appliesToRebuyAddOn ? ` (${t("prizes_fee_applies_rebuy_addon_short")})` : ""}
              </p>
              <p className="text-lg font-medium text-amber-400">
                -{formatCurrency(fee.totalRetained, data.currency, "es-MX")}
              </p>
            </div>
            <div className="flex items-baseline justify-between border-t border-neutral-800 pt-2">
              <p className="text-sm text-neutral-400">{t("prizes_pool")}</p>
              <p className="text-3xl font-bold text-white">{formatCurrency(data.prizePool, data.currency, "es-MX")}</p>
            </div>
          </div>
        ) : (
          <>
            <p className="text-sm text-neutral-400">{t("prizes_pool")}</p>
            <p className="text-3xl font-bold text-white">{formatCurrency(data.prizePool, data.currency, "es-MX")}</p>
          </>
        )}
      </div>

      {editable ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-neutral-400">{t("prizes_edit_hint")}</p>
            <button
              type="button"
              onClick={addRow}
              className="shrink-0 rounded-lg bg-accent-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-500"
            >
              {t("prizes_add_place")}
            </button>
          </div>

          {rows.length === 0 ? (
            <p className="text-neutral-500">{t("prizes_none")}</p>
          ) : (
            <table className="w-full overflow-hidden rounded-2xl border border-neutral-800 text-sm">
              <thead className="bg-neutral-900 text-neutral-400">
                <tr>
                  <th className="px-4 py-2 text-left">{t("prizes_place")}</th>
                  <th className="px-4 py-2 text-left">{t("prizes_percentage")}</th>
                  <th className="px-4 py-2 text-left">{t("prizes_amount")}</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800 bg-neutral-900/40">
                {rows.map((r, idx) => (
                  <tr key={r.key}>
                    <td className="px-4 py-2 text-white">#{idx + 1}</td>
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="any"
                          aria-label={`${t("prizes_percentage")} #${idx + 1}`}
                          className="w-24 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-white focus:border-accent-500 focus:outline-none"
                          value={r.percentage}
                          onChange={(e) => updateRow(r.key, e.target.value === "" ? "" : Number(e.target.value))}
                        />
                        <span className="text-neutral-400">%</span>
                      </div>
                    </td>
                    <td className="px-4 py-2 font-medium text-accent-400">
                      {formatCurrency(
                        Math.round(((data.prizePool * (Number(r.percentage) || 0)) / 100) * 100) / 100,
                        data.currency,
                        "es-MX"
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => removeRow(r.key)}
                        className="text-xs text-neutral-500 hover:text-red-400"
                      >
                        {t("wizard_level_remove")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <p
            className={`text-sm ${
              overLimit ? "text-red-400" : roundedTotal === 100 ? "text-emerald-400" : "text-amber-400"
            }`}
          >
            {t("prizes_total")}: {roundedTotal}%
            {overLimit
              ? ` — ${t("prizes_total_over")}`
              : roundedTotal !== 100
                ? ` — ${t("wizard_prize_total_warning")}`
                : ""}
          </p>

          {error && <p className="text-sm text-red-400">{error}</p>}

          <button
            type="button"
            onClick={savePrizes}
            disabled={saving || overLimit}
            className="rounded-xl bg-accent-600 px-5 py-2 text-sm font-semibold text-white hover:bg-accent-500 disabled:opacity-50"
          >
            {saved ? t("prizes_saved") : t("prizes_save")}
          </button>
        </div>
      ) : (
        <>
          <p className="text-xs text-amber-400">{t("prizes_locked_hint")}</p>
      {data.payouts.length === 0 ? (
        <p className="text-neutral-500">{t("prizes_none")}</p>
      ) : (
        <table className="w-full overflow-hidden rounded-2xl border border-neutral-800 text-sm">
          <thead className="bg-neutral-900 text-neutral-400">
            <tr>
              <th className="px-4 py-2 text-left">{t("prizes_place")}</th>
              <th className="px-4 py-2 text-left">{t("prizes_percentage")}</th>
              <th className="px-4 py-2 text-left">{t("prizes_amount")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800 bg-neutral-900/40">
            {data.payouts.map((p: any) => (
              <tr key={p.position}>
                <td className="px-4 py-2 text-white">#{p.position}</td>
                <td className="px-4 py-2 text-neutral-300">{p.percentage}%</td>
                <td className="px-4 py-2 font-medium text-accent-400">
                  {formatCurrency(p.amount, data.currency, "es-MX")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
        </>
      )}
    </div>
  );
}

type LevelRow = {
  key: string;
  // True once this row has been persisted to the server. Once the
  // tournament leaves "draft", existing rows become read-only — only rows
  // added in this session (existing: false) can still be edited or removed,
  // and they can only be appended after the existing ones.
  existing: boolean;
  isBreak: boolean;
  isAddOnBreak: boolean;
  smallBlind: number | "";
  bigBlind: number | "";
  ante: number | "";
  durationMinutes: number | "";
  breakLabel: string;
};

function serverLevelsToRows(levels: any[]): LevelRow[] {
  return levels.map((l) => ({
    key: l.id,
    existing: true,
    isBreak: l.isBreak,
    isAddOnBreak: !!l.isAddOnBreak,
    smallBlind: l.smallBlind ?? "",
    bigBlind: l.bigBlind ?? "",
    ante: l.ante ?? "",
    durationMinutes: l.durationMinutes,
    breakLabel: l.breakLabel ?? "",
  }));
}

function LevelsTab({ data, id, adminToken, setData }: any) {
  const { t, lang } = useI18n();
  const locked = data.status !== "draft";

  const [levels, setLevels] = useState<LevelRow[]>(() => serverLevelsToRows(data.levels));
  const [linkDurations, setLinkDurations] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const newKeyRef = useRef(0);
  function nextKey() {
    newKeyRef.current += 1;
    return `new-${newKeyRef.current}`;
  }

  // Consecutive level numbering that skips breaks entirely, matching the
  // numbering shown on the clock tab and the public display.
  const levelNumbers = useMemo(() => {
    let counter = 0;
    return levels.map((l) => {
      if (l.isBreak) return null;
      counter += 1;
      return counter;
    });
  }, [levels]);

  const totalLevelMinutes = useMemo(
    () => levels.reduce((sum, l) => sum + (typeof l.durationMinutes === "number" ? l.durationMinutes : 0), 0),
    [levels]
  );

  function updateLevel(key: string, patch: Partial<LevelRow>) {
    setLevels((prev) =>
      prev.map((l) => (l.key === key && (!locked || !l.existing) ? { ...l, ...patch } : l))
    );
  }

  function updateLevelDuration(key: string, durationMinutes: number | "") {
    if (linkDurations) {
      // "Edit together" mode: applies to every level and break this session
      // is still allowed to touch — existing rows stay put once locked.
      setLevels((prev) => prev.map((l) => (locked && l.existing ? l : { ...l, durationMinutes })));
    } else {
      updateLevel(key, { durationMinutes });
    }
  }

  function addLevel() {
    const last = [...levels].reverse().find((l) => !l.isBreak);
    setLevels((prev) => [
      ...prev,
      {
        key: nextKey(),
        existing: false,
        isBreak: false,
        isAddOnBreak: false,
        smallBlind: last ? Number(last.smallBlind) * 2 : 25,
        bigBlind: last ? Number(last.bigBlind) * 2 : 50,
        ante: last ? last.ante : 0,
        durationMinutes: last ? last.durationMinutes : 15,
        breakLabel: "",
      },
    ]);
  }

  function addBreak() {
    setLevels((prev) => [
      ...prev,
      {
        key: nextKey(),
        existing: false,
        isBreak: true,
        isAddOnBreak: false,
        smallBlind: "",
        bigBlind: "",
        ante: "",
        durationMinutes: 15,
        breakLabel: lang === "es" ? "Descanso" : "Break",
      },
    ]);
  }

  function removeLevel(key: string) {
    setLevels((prev) => {
      const row = prev.find((l) => l.key === key);
      if (!row) return prev;
      if (locked && row.existing) return prev;
      if (prev.length <= 1) return prev;
      return prev.filter((l) => l.key !== key);
    });
  }

  function moveBreakRow(key: string, direction: -1 | 1) {
    setLevels((prev) => moveBreak(prev, key, direction, locked));
  }

  function toggleAddOnBreak(key: string, checked: boolean) {
    setLevels((prev) =>
      setAddOnBreak(
        prev,
        key,
        checked,
        locked,
        lang === "es" ? "Descanso de add-on" : "Add-on Break",
        lang === "es" ? "Descanso" : "Break"
      )
    );
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const payload = {
        adminToken,
        levels: levels.map((l, idx) => ({
          order: idx,
          isBreak: l.isBreak,
          isAddOnBreak: l.isBreak && l.isAddOnBreak,
          smallBlind: l.isBreak ? null : Number(l.smallBlind) || 0,
          bigBlind: l.isBreak ? null : Number(l.bigBlind) || 0,
          ante: l.isBreak ? null : Number(l.ante) || 0,
          durationMinutes: Number(l.durationMinutes) || 1,
          breakLabel: l.isBreak ? l.breakLabel || (lang === "es" ? "Descanso" : "Break") : null,
        })),
      };
      const res = await fetch(`/api/tournaments/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t("wizard_error_generic"));
      setData(json);
      setLevels(serverLevelsToRows(json.levels));
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const inputClass =
    "w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-white text-sm focus:border-accent-500 focus:outline-none disabled:opacity-50";
  const labelClass = "block text-xs font-medium text-neutral-400 mb-1";

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
          <h3 className="font-semibold text-white">{t("wizard_section_levels")}</h3>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setLinkDurations((v) => !v)}
              title={t("wizard_level_link_duration_hint")}
              aria-pressed={linkDurations}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                linkDurations
                  ? "bg-accent-600 text-white hover:bg-accent-500"
                  : "border border-neutral-700 text-neutral-200 hover:border-neutral-500"
              }`}
            >
              🔗 {t("wizard_level_link_duration")}
            </button>
            <button
              type="button"
              onClick={addLevel}
              className="rounded-lg bg-accent-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-500"
            >
              {t("wizard_level_add")}
            </button>
            <button
              type="button"
              onClick={addBreak}
              className="rounded-lg border border-neutral-700 px-3 py-1.5 text-sm text-neutral-200 hover:border-neutral-500"
            >
              {t("wizard_level_add_break")}
            </button>
          </div>
        </div>
        <p className="mb-3 text-sm text-neutral-400">
          {t("wizard_level_total_time", { time: formatDurationHuman(totalLevelMinutes, lang) })}
        </p>
        {locked && <p className="mb-3 text-xs text-amber-400">{t("levels_locked_hint")}</p>}
        {linkDurations && (
          <p className="mb-3 text-xs text-accent-400">{t("wizard_level_link_duration_hint")}</p>
        )}

        <div className="space-y-3">
          {levels.map((l, idx) => {
            const rowLocked = locked && l.existing;
            return (
              <div
                key={l.key}
                className={`rounded-xl border p-3 ${
                  l.isBreak ? "border-amber-700/60 bg-amber-900/10" : "border-neutral-800"
                } ${rowLocked ? "opacity-70" : ""}`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="flex items-center gap-2 text-sm font-medium text-neutral-300">
                    {l.isBreak ? t("wizard_level_break") : t("wizard_level_number", { n: levelNumbers[idx] ?? idx + 1 })}
                    {locked && !l.existing && (
                      <span className="rounded-full bg-accent-900/50 px-2 py-0.5 text-xs text-accent-300">
                        {t("levels_new_badge")}
                      </span>
                    )}
                  </span>
                  {!rowLocked && (
                    <div className="flex items-center gap-3">
                      {l.isBreak && !rowLocked && (
                      <span className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveBreakRow(l.key, -1)}
                          disabled={!canMoveBreak(levels, l.key, -1, locked)}
                          aria-label={t("wizard_level_move_up")}
                          title={t("wizard_level_move_up")}
                          className="rounded-md border border-neutral-700 px-2 py-0.5 text-xs text-neutral-300 hover:border-accent-500 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-neutral-700"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          onClick={() => moveBreakRow(l.key, 1)}
                          disabled={!canMoveBreak(levels, l.key, 1, locked)}
                          aria-label={t("wizard_level_move_down")}
                          title={t("wizard_level_move_down")}
                          className="rounded-md border border-neutral-700 px-2 py-0.5 text-xs text-neutral-300 hover:border-accent-500 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-neutral-700"
                        >
                          ▼
                        </button>
                      </span>
                    )}
                      <button
                        type="button"
                        onClick={() => removeLevel(l.key)}
                        className="text-xs text-neutral-500 hover:text-red-400"
                      >
                        {t("wizard_level_remove")}
                      </button>
                    </div>
                  )}
                </div>
                {l.isBreak ? (
                  <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelClass}>{t("wizard_level_break_label")}</label>
                      <input
                        className={inputClass}
                        value={l.breakLabel}
                        disabled={rowLocked}
                        onChange={(e) => updateLevel(l.key, { breakLabel: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>{t("wizard_level_duration")}</label>
                      <input
                        type="number"
                        min={1}
                        className={inputClass}
                        value={l.durationMinutes}
                        disabled={rowLocked}
                        onChange={(e) =>
                          updateLevelDuration(l.key, e.target.value === "" ? "" : Number(e.target.value))
                        }
                      />
                    </div>
                  </div>
                    <label className="mt-3 flex items-start gap-2 text-xs text-neutral-300">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={l.isAddOnBreak}
                        disabled={
                          rowLocked ||
                          !canToggleAddOnBreak(levels, l.key, locked) ||
                          (!data.allowAddOn && !l.isAddOnBreak)
                        }
                        onChange={(e) => toggleAddOnBreak(l.key, e.target.checked)}
                      />
                      <span>
                        {t("level_addon_break_label")}
                        <span className="block text-neutral-500">
                          {data.allowAddOn ? t("level_addon_break_hint") : t("level_addon_break_needs_addon")}
                        </span>
                      </span>
                    </label>
                  </>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div>
                      <label className={labelClass}>{t("wizard_level_small")}</label>
                      <input
                        type="number"
                        min={0}
                        className={inputClass}
                        value={l.smallBlind}
                        disabled={rowLocked}
                        onChange={(e) =>
                          updateLevel(l.key, { smallBlind: e.target.value === "" ? "" : Number(e.target.value) })
                        }
                      />
                    </div>
                    <div>
                      <label className={labelClass}>{t("wizard_level_big")}</label>
                      <input
                        type="number"
                        min={0}
                        className={inputClass}
                        value={l.bigBlind}
                        disabled={rowLocked}
                        onChange={(e) =>
                          updateLevel(l.key, { bigBlind: e.target.value === "" ? "" : Number(e.target.value) })
                        }
                      />
                    </div>
                    <div>
                      <label className={labelClass}>{t("wizard_level_ante")}</label>
                      <input
                        type="number"
                        min={0}
                        className={inputClass}
                        value={l.ante}
                        disabled={rowLocked}
                        onChange={(e) =>
                          updateLevel(l.key, { ante: e.target.value === "" ? "" : Number(e.target.value) })
                        }
                      />
                    </div>
                    <div>
                      <label className={labelClass}>{t("wizard_level_duration")}</label>
                      <input
                        type="number"
                        min={1}
                        className={inputClass}
                        value={l.durationMinutes}
                        disabled={rowLocked}
                        onChange={(e) =>
                          updateLevelDuration(l.key, e.target.value === "" ? "" : Number(e.target.value))
                        }
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-sm text-neutral-400">
          {t("wizard_level_total_time", { time: formatDurationHuman(totalLevelMinutes, lang) })}
        </p>
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      <button
        type="button"
        onClick={save}
        disabled={saving}
        className="rounded-xl bg-accent-600 px-5 py-2.5 font-semibold text-white hover:bg-accent-500 disabled:opacity-60"
      >
        {saved ? t("levels_saved") : t("levels_save")}
      </button>
    </div>
  );
}

/** Tiny mock of the public display used inside each layout option card. */
function ScreenLayoutPreview({ layoutId }: { layoutId: ScreenLayoutId }) {
  return (
    <div className="w-full rounded-lg bg-black p-2">
      <div className="text-center font-mono text-lg font-bold leading-none text-white">88:88</div>
      {layoutId === "simple" && (
        <div className="mt-1.5 rounded border border-neutral-800 py-1 text-center text-[10px] text-neutral-400">
          100/200
        </div>
      )}
      {(layoutId === "now_next" || layoutId === "all_data") && (
        <div className="mt-1.5 grid grid-cols-2 gap-1">
          <div className="rounded border border-neutral-800 py-1 text-center text-[10px] text-neutral-400">100/200</div>
          <div className="rounded border border-neutral-800 py-1 text-center text-[10px] text-neutral-600">200/400</div>
        </div>
      )}
      {layoutId === "all_data" && (
        <div className="mt-1.5 grid grid-cols-3 gap-1">
          <div className="rounded border border-neutral-800 py-1 text-center text-[9px] text-neutral-500">12</div>
          <div className="rounded border border-neutral-800 py-1 text-center text-[9px] text-neutral-500">12</div>
          <div className="rounded border border-neutral-800 py-1 text-center text-[9px] text-neutral-500">$$$</div>
        </div>
      )}
    </div>
  );
}

function SettingsTab({ data, id, adminToken, setData }: any) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    name: data.name,
    currency: data.currency,
    buyIn: data.buyIn,
    startingStack: data.startingStack,
    allowRebuy: data.allowRebuy,
    rebuyPrice: data.rebuyPrice ?? 0,
    rebuyStack: data.rebuyStack ?? data.startingStack,
    maxRebuys: (data.maxRebuys ?? "") as number | "",
    allowAddOn: data.allowAddOn,
    addOnPrice: data.addOnPrice ?? 0,
    addOnStack: data.addOnStack ?? data.startingStack,
    allowDealerAddOn: data.chipPlan?.allowDealerAddOn ?? false,
    dealerAddOnPrice: data.chipPlan?.dealerAddOnPrice ?? 0,
    dealerAddOnStack: data.chipPlan?.dealerAddOnStack ?? data.startingStack,
    feeEnabled: (data.organizerFee?.mode ?? "none") !== "none",
    feeMode: (data.organizerFee?.mode && data.organizerFee.mode !== "none" ? data.organizerFee.mode : "percentage") as "percentage" | "fixed",
    feeValue: data.organizerFee?.value ?? 0,
    feeAppliesToRebuyAddOn: data.organizerFee?.appliesToRebuyAddOn ?? false,
    themeColor: (data.themeColor ?? "emerald") as ThemeColorId,
    screenLayout: (data.screenLayout ?? DEFAULT_SCREEN_LAYOUT) as ScreenLayoutId,
    logoUrl: (data.tournamentLogoUrl ?? null) as string | null,
    narratorEnabled: data.narratorEnabled ?? false,
  });
  const [saved, setSaved] = useState(false);
  const locked = data.status !== "draft";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      const { feeEnabled, feeMode, feeValue, feeAppliesToRebuyAddOn, maxRebuys, ...rest } = form;
      const payload = {
        ...rest,
        // Blank = unlimited (null); only meaningful while rebuys are enabled.
        maxRebuys: form.allowRebuy && maxRebuys !== "" ? Number(maxRebuys) : null,
        feeMode: feeEnabled ? feeMode : "none",
        feeValue: feeEnabled ? feeValue : 0,
        feeAppliesToRebuyAddOn: feeEnabled ? feeAppliesToRebuyAddOn : false,
      };
      const tournamentRes = await fetch(`/api/tournaments/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adminToken, ...payload }),
      });
      const tournamentJson = await tournamentRes.json();
      if (!tournamentRes.ok) throw new Error(tournamentJson.error);
      setData(tournamentJson);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  }

  const inputClass = "w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-white text-sm focus:border-accent-500 focus:outline-none disabled:opacity-50";
  const labelClass = "block text-xs font-medium text-neutral-400 mb-1";

  return (
    <form onSubmit={save} className="space-y-5 rounded-2xl border border-neutral-800 bg-neutral-900/50 p-6">
      <h3 className="font-semibold text-white">{t("settings_title")}</h3>
      {locked && <p className="text-xs text-amber-400">{t("settings_locked_hint")}</p>}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className={labelClass}>{t("wizard_name")}</label>
          <input className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div>
          <label className={labelClass}>{t("wizard_currency")}</label>
          <input className={inputClass} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} disabled={locked} />
        </div>
        <div>
          <label className={labelClass}>{t("wizard_buyIn")}</label>
          <input type="number" className={inputClass} value={form.buyIn} onChange={(e) => setForm({ ...form, buyIn: Number(e.target.value) })} />
        </div>
        <div>
          <label className={labelClass}>{t("wizard_startingStack")}</label>
          <input
            type="number"
            className={inputClass}
            value={form.startingStack}
            onChange={(e) => setForm({ ...form, startingStack: Number(e.target.value) })}
            disabled={locked}
          />
        </div>
      </div>

      <div className="rounded-xl border border-neutral-800 p-4">
        <label className="flex items-center gap-2 text-white text-sm font-medium">
          <input type="checkbox" checked={form.allowRebuy} onChange={(e) => setForm({ ...form, allowRebuy: e.target.checked })} />
          {t("wizard_allowRebuy")}
        </label>
        {form.allowRebuy && (
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <label className={labelClass}>{t("wizard_rebuyPrice")}</label>
              <input type="number" className={inputClass} value={form.rebuyPrice} onChange={(e) => setForm({ ...form, rebuyPrice: Number(e.target.value) })} />
            </div>
            <div>
              <label className={labelClass}>{t("wizard_rebuyStack")}</label>
              <input type="number" className={inputClass} value={form.rebuyStack} onChange={(e) => setForm({ ...form, rebuyStack: Number(e.target.value) })} />
            </div>
            <div>
              <label className={labelClass}>{t("wizard_maxRebuys")}</label>
              <input
                type="number"
                min={0}
                step={1}
                className={inputClass}
                value={form.maxRebuys}
                onChange={(e) => setForm({ ...form, maxRebuys: e.target.value === "" ? "" : Number(e.target.value) })}
              />
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-neutral-800 p-4">
        <label className="flex items-center gap-2 text-white text-sm font-medium">
          <input type="checkbox" checked={form.allowAddOn} onChange={(e) => setForm({ ...form, allowAddOn: e.target.checked })} />
          {t("wizard_allowAddOn")}
        </label>
        {form.allowAddOn && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelClass}>{t("wizard_addOnPrice")}</label>
              <input type="number" className={inputClass} value={form.addOnPrice} onChange={(e) => setForm({ ...form, addOnPrice: Number(e.target.value) })} />
            </div>
            <div>
              <label className={labelClass}>{t("wizard_addOnStack")}</label>
              <input type="number" className={inputClass} value={form.addOnStack} onChange={(e) => setForm({ ...form, addOnStack: Number(e.target.value) })} />
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-neutral-800 p-4">
        <label className="flex items-center gap-2 text-white text-sm font-medium">
          <input
            type="checkbox"
            checked={form.allowDealerAddOn}
            onChange={(e) => setForm({ ...form, allowDealerAddOn: e.target.checked })}
          />
          {t("settings_dealer_addon_enable")}
        </label>
        <p className="mt-1 text-xs text-neutral-500">{t("settings_dealer_addon_hint")}</p>
        {form.allowDealerAddOn && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelClass}>{t("settings_dealer_addon_price")}</label>
              <input
                type="number"
                className={inputClass}
                value={form.dealerAddOnPrice}
                onChange={(e) => setForm({ ...form, dealerAddOnPrice: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className={labelClass}>{t("settings_dealer_addon_stack")}</label>
              <input
                type="number"
                className={inputClass}
                value={form.dealerAddOnStack}
                onChange={(e) => setForm({ ...form, dealerAddOnStack: Number(e.target.value) })}
              />
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-neutral-800 p-4">
        <label className="flex items-center gap-2 text-white text-sm font-medium">
          <input
            type="checkbox"
            checked={form.feeEnabled}
            onChange={(e) => setForm({ ...form, feeEnabled: e.target.checked })}
            disabled={locked}
          />
          {t("settings_fee_enable")}
        </label>
        <p className="mt-1 text-xs text-neutral-500">{t("settings_fee_hint")}</p>
        {locked && <p className="mt-1 text-xs text-amber-400">{t("settings_fee_locked_hint")}</p>}
        {form.feeEnabled && (
          <div className="mt-3 space-y-3">
            <div className="flex gap-2">
              <button
                type="button"
                disabled={locked}
                onClick={() => setForm({ ...form, feeMode: "percentage" })}
                className={`rounded-lg border px-3 py-1.5 text-sm transition-colors disabled:opacity-50 ${
                  form.feeMode === "percentage"
                    ? "border-accent-500 bg-accent-500/10 text-white"
                    : "border-neutral-700 text-neutral-300 hover:border-neutral-500"
                }`}
              >
                {t("settings_fee_mode_percentage")}
              </button>
              <button
                type="button"
                disabled={locked}
                onClick={() => setForm({ ...form, feeMode: "fixed" })}
                className={`rounded-lg border px-3 py-1.5 text-sm transition-colors disabled:opacity-50 ${
                  form.feeMode === "fixed"
                    ? "border-accent-500 bg-accent-500/10 text-white"
                    : "border-neutral-700 text-neutral-300 hover:border-neutral-500"
                }`}
              >
                {t("settings_fee_mode_fixed")}
              </button>
            </div>
            <div>
              <label className={labelClass}>
                {form.feeMode === "percentage" ? t("settings_fee_value_percentage") : t("settings_fee_value_fixed")}
              </label>
              <input
                type="number"
                min={0}
                max={form.feeMode === "percentage" ? 100 : undefined}
                className={inputClass}
                value={form.feeValue}
                onChange={(e) => setForm({ ...form, feeValue: Number(e.target.value) })}
                disabled={locked}
              />
              {form.feeMode === "fixed" && (
                <p className="mt-1 text-xs text-neutral-500">{t("settings_fee_value_fixed_hint")}</p>
              )}
            </div>
            <label className="flex items-center gap-2 text-sm text-neutral-300">
              <input
                type="checkbox"
                checked={form.feeAppliesToRebuyAddOn}
                onChange={(e) => setForm({ ...form, feeAppliesToRebuyAddOn: e.target.checked })}
                disabled={locked}
              />
              {t("settings_fee_applies_rebuy_addon")}
            </label>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-neutral-800 p-4">
        <label className={labelClass}>{t("settings_theme_color")}</label>
        <p className="mb-3 text-xs text-neutral-500">{t("settings_theme_color_hint")}</p>
        <div className="flex flex-wrap gap-3">
          {THEME_COLOR_IDS.map((colorId) => (
            <button
              key={colorId}
              type="button"
              title={t(THEME_COLORS[colorId].labelKey)}
              aria-label={t(THEME_COLORS[colorId].labelKey)}
              onClick={() => setForm({ ...form, themeColor: colorId })}
              className={`h-9 w-9 rounded-full ring-offset-2 ring-offset-neutral-900 transition-all ${
                form.themeColor === colorId ? "ring-2 ring-white scale-110" : "ring-1 ring-white/10 hover:ring-white/40"
              }`}
              style={{ backgroundColor: THEME_COLORS[colorId].swatch }}
            />
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-neutral-800 p-4">
        <label className={labelClass}>{t("settings_screen_layout_title")}</label>
        <p className="mb-3 text-xs text-neutral-500">{t("settings_screen_layout_hint")}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {SCREEN_LAYOUT_IDS.map((layoutId) => {
            const selected = form.screenLayout === layoutId;
            return (
              <button
                key={layoutId}
                type="button"
                onClick={() => setForm({ ...form, screenLayout: layoutId })}
                className={`flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition-colors ${
                  selected ? "border-accent-500 bg-accent-500/10" : "border-neutral-800 hover:border-neutral-600"
                }`}
              >
                <div className="flex w-full items-center gap-2">
                  <span
                    className={`h-4 w-4 shrink-0 rounded-full border-2 ${
                      selected ? "border-accent-500 bg-accent-500" : "border-neutral-600"
                    }`}
                  />
                  <span className="text-sm font-semibold text-white">{t(`settings_screen_layout_${layoutId}`)}</span>
                </div>
                <ScreenLayoutPreview layoutId={layoutId} />
                <p className="text-xs text-neutral-500">{t(`settings_screen_layout_${layoutId}_desc`)}</p>
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-neutral-800 p-4">
        <label className="flex items-center gap-2 text-white text-sm font-medium">
          <input
            type="checkbox"
            checked={form.narratorEnabled}
            onChange={(e) => setForm({ ...form, narratorEnabled: e.target.checked })}
          />
          {t("settings_narrator_enable")}
        </label>
        <p className="mt-1 text-xs text-neutral-500">{t("settings_narrator_hint")}</p>
      </div>

      <div className="rounded-xl border border-neutral-800 p-4">
        <LogoUploadField
          label={t("settings_tournament_logo_label")}
          hint={t("settings_tournament_logo_hint")}
          value={form.logoUrl}
          onChange={(logoUrl) => setForm({ ...form, logoUrl })}
        />
      </div>

      <button type="submit" className="rounded-xl bg-accent-600 px-5 py-2.5 font-semibold text-white hover:bg-accent-500">
        {saved ? t("settings_saved") : t("settings_save")}
      </button>
    </form>
  );
}

type ChipPhase = "initial" | "rebuy" | "addon" | "dealer_addon";

type ChipRow = {
  key: string;
  phase: ChipPhase;
  value: number | "";
  color: string;
  count: number | "";
};

type ExpectedField = "expectedPlayers" | "expectedRebuys" | "expectedAddOns" | "expectedDealerAddOns";

// Each phase drives its own chip math: whether it's shown at all, which stack
// size its denominations should add up to, and which manual "expected
// occurrences" field multiplies a single stack into the total volume needed.
// The dealer add-on phase is purely logistics — its cost is a tip for the
// dealers and is never part of computePrizePool()/the prize pool math.
const CHIP_PHASES: {
  key: ChipPhase;
  titleKey: DictKey;
  enabled: (data: any) => boolean;
  stack: (data: any) => number | null;
  expectedField: ExpectedField;
  expectedLabelKey: DictKey;
}[] = [
  {
    key: "initial",
    titleKey: "chips_section_initial",
    enabled: () => true,
    stack: (data) => data.startingStack ?? null,
    expectedField: "expectedPlayers",
    expectedLabelKey: "chips_expected_players",
  },
  {
    key: "rebuy",
    titleKey: "chips_section_rebuy",
    enabled: (data) => !!data.allowRebuy,
    stack: (data) => data.rebuyStack ?? null,
    expectedField: "expectedRebuys",
    expectedLabelKey: "chips_expected_rebuys",
  },
  {
    key: "addon",
    titleKey: "chips_section_addon",
    enabled: (data) => !!data.allowAddOn,
    stack: (data) => data.addOnStack ?? null,
    expectedField: "expectedAddOns",
    expectedLabelKey: "chips_expected_addons",
  },
  {
    key: "dealer_addon",
    titleKey: "chips_section_dealer_addon",
    enabled: (data) => !!data.chipPlan?.allowDealerAddOn,
    stack: (data) => data.chipPlan?.dealerAddOnStack ?? null,
    expectedField: "expectedDealerAddOns",
    expectedLabelKey: "chips_expected_dealer_addons",
  },
];

function serverDenomsToRows(denominations: any[] | undefined): ChipRow[] {
  return (denominations ?? [])
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((d) => ({
      key: d.id,
      phase: d.phase as ChipPhase,
      value: d.value,
      color: d.color,
      count: d.count,
    }));
}

function ChipsSummaryTab({ data, id, adminToken, setData }: any) {
  const { t } = useI18n();

  const [expected, setExpected] = useState({
    expectedPlayers: data.chipPlan?.expectedPlayers ?? 0,
    expectedRebuys: data.chipPlan?.expectedRebuys ?? 0,
    expectedAddOns: data.chipPlan?.expectedAddOns ?? 0,
    expectedDealerAddOns: data.chipPlan?.expectedDealerAddOns ?? 0,
  });
  const [rows, setRows] = useState<ChipRow[]>(() => serverDenomsToRows(data.chipPlan?.denominations));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const newKeyRef = useRef(0);
  function nextKey() {
    newKeyRef.current += 1;
    return `new-${newKeyRef.current}`;
  }

  function rowsForPhase(phase: ChipPhase) {
    return rows.filter((r) => r.phase === phase);
  }

  function addRow(phase: ChipPhase) {
    setRows((prev) => [...prev, { key: nextKey(), phase, value: "", color: "", count: "" }]);
  }

  function updateRow(key: string, patch: Partial<ChipRow>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function removeRow(key: string) {
    setRows((prev) => prev.filter((r) => r.key !== key));
  }

  const enabledPhaseKeys = useMemo(
    () => new Set(CHIP_PHASES.filter((p) => p.enabled(data)).map((p) => p.key)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.allowRebuy, data.allowAddOn, data.chipPlan?.allowDealerAddOn]
  );

  const grandTotal = useMemo(() => {
    const totals = new Map<string, { value: number; color: string; count: number }>();
    for (const row of rows) {
      if (!enabledPhaseKeys.has(row.phase)) continue;
      const value = Number(row.value) || 0;
      const count = Number(row.count) || 0;
      const color = row.color.trim();
      if (value <= 0 || count <= 0 || !color) continue;
      const phaseConfig = CHIP_PHASES.find((p) => p.key === row.phase)!;
      const multiplier = Number((expected as any)[phaseConfig.expectedField]) || 0;
      const volume = count * multiplier;
      if (volume <= 0) continue;
      const groupKey = `${value}|${color.toLowerCase()}`;
      const existing = totals.get(groupKey);
      if (existing) existing.count += volume;
      else totals.set(groupKey, { value, color, count: volume });
    }
    return Array.from(totals.values()).sort((a, b) => a.value - b.value || a.color.localeCompare(b.color));
  }, [rows, enabledPhaseKeys, expected]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const payload = {
        adminToken,
        expectedPlayers: Number(expected.expectedPlayers) || 0,
        expectedRebuys: Number(expected.expectedRebuys) || 0,
        expectedAddOns: Number(expected.expectedAddOns) || 0,
        expectedDealerAddOns: Number(expected.expectedDealerAddOns) || 0,
        chipDenominations: rows
          .filter((r) => r.color.trim() !== "" && r.value !== "" && Number(r.value) > 0 && r.count !== "")
          .map((r) => ({
            phase: r.phase,
            value: Number(r.value),
            color: r.color.trim(),
            count: Number(r.count),
          })),
      };
      const res = await fetch(`/api/tournaments/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t("wizard_error_generic"));
      setData(json);
      setRows(serverDenomsToRows(json.chipPlan?.denominations));
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const inputClass =
    "w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-white text-sm focus:border-accent-500 focus:outline-none disabled:opacity-50";
  const labelClass = "block text-xs font-medium text-neutral-400 mb-1";

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-5">
        <h3 className="font-semibold text-white">{t("chips_title")}</h3>
        <p className="mt-1 text-sm text-neutral-500">{t("chips_hint")}</p>
      </div>

      {CHIP_PHASES.filter((phase) => phase.enabled(data)).map((phase) => {
        const phaseRows = rowsForPhase(phase.key);
        const target = phase.stack(data);
        const currentSum = phaseRows.reduce(
          (sum, r) => sum + (Number(r.value) || 0) * (Number(r.count) || 0),
          0
        );
        const hasMismatch = target != null && phaseRows.length > 0 && currentSum !== target;

        return (
          <div key={phase.key} className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <h3 className="font-semibold text-white">{t(phase.titleKey)}</h3>
              <button
                type="button"
                onClick={() => addRow(phase.key)}
                className="rounded-lg bg-accent-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-500"
              >
                {t("chips_denom_add_row")}
              </button>
            </div>

            <div className="mb-4 max-w-[220px]">
              <label className={labelClass}>{t(phase.expectedLabelKey)}</label>
              <input
                type="number"
                min={0}
                className={inputClass}
                value={(expected as any)[phase.expectedField]}
                onChange={(e) =>
                  setExpected((prev) => ({ ...prev, [phase.expectedField]: e.target.value === "" ? "" : Number(e.target.value) }))
                }
              />
            </div>

            {phaseRows.length === 0 ? (
              <p className="text-sm text-neutral-500">{t("chips_no_rows")}</p>
            ) : (
              <div className="space-y-3">
                {phaseRows.map((row) => {
                  const subtotal = (Number(row.value) || 0) * (Number(row.count) || 0);
                  const multiplier = Number((expected as any)[phase.expectedField]) || 0;
                  const volume = (Number(row.count) || 0) * multiplier;
                  return (
                    <div key={row.key} className="rounded-xl border border-neutral-800 p-3">
                      <div className="grid gap-3 sm:grid-cols-4">
                        <div>
                          <label className={labelClass}>{t("chips_denom_value")}</label>
                          <input
                            type="number"
                            min={0}
                            className={inputClass}
                            value={row.value}
                            onChange={(e) =>
                              updateRow(row.key, { value: e.target.value === "" ? "" : Number(e.target.value) })
                            }
                          />
                        </div>
                        <div>
                          <label className={labelClass}>{t("chips_denom_color")}</label>
                          <ChipColorPicker
                            value={row.color}
                            placeholder={t("chips_denom_color_placeholder")}
                            onChange={(colorId) => updateRow(row.key, { color: colorId })}
                          />
                        </div>
                        <div>
                          <label className={labelClass}>{t("chips_denom_count")}</label>
                          <input
                            type="number"
                            min={0}
                            className={inputClass}
                            value={row.count}
                            onChange={(e) =>
                              updateRow(row.key, { count: e.target.value === "" ? "" : Number(e.target.value) })
                            }
                          />
                        </div>
                        <div className="flex items-end justify-between gap-2">
                          <div className="text-xs text-neutral-500">
                            <p>= {subtotal.toLocaleString()}</p>
                            <p>{t("chips_volume")}: {volume.toLocaleString()}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeRow(row.key)}
                            className="text-xs text-neutral-500 hover:text-red-400 shrink-0"
                          >
                            {t("chips_denom_remove")}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {target != null && phaseRows.length > 0 && (
              <p className={`mt-3 text-xs ${hasMismatch ? "text-amber-400" : "text-accent-400"}`}>
                {t("chips_current_total")}: {currentSum.toLocaleString()} / {t("chips_target_total")}: {target.toLocaleString()}
                {" — "}
                {hasMismatch ? t("chips_mismatch_warning") : t("chips_match_ok")}
              </p>
            )}
          </div>
        );
      })}

      <div className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-5">
        <h3 className="font-semibold text-white">{t("chips_grand_total_title")}</h3>
        <p className="mt-1 mb-3 text-sm text-neutral-500">{t("chips_grand_total_hint")}</p>
        {grandTotal.length === 0 ? (
          <p className="text-sm text-neutral-500">{t("chips_grand_total_empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-neutral-500">
                  <th className="py-2 pr-4">{t("chips_grand_total_color")}</th>
                  <th className="py-2 pr-4">{t("chips_grand_total_value")}</th>
                  <th className="py-2 pr-4">{t("chips_grand_total_count")}</th>
                </tr>
              </thead>
              <tbody>
                {grandTotal.map((row) => (
                  <tr key={`${row.value}|${row.color}`} className="border-t border-neutral-800">
                    <td className="py-2 pr-4 text-neutral-200">
                      <span className="flex items-center gap-2">
                        <PokerChipIcon colorId={row.color} size={22} />
                        {chipColorLabel(row.color, t)}
                      </span>
                    </td>
                    <td className="py-2 pr-4 text-neutral-200">{row.value.toLocaleString()}</td>
                    <td className="py-2 pr-4 font-semibold text-white">{row.count.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      <button
        type="button"
        onClick={save}
        disabled={saving}
        className="rounded-xl bg-accent-600 px-5 py-2.5 font-semibold text-white hover:bg-accent-500 disabled:opacity-60"
      >
        {saved ? t("chips_saved") : t("chips_save")}
      </button>
    </div>
  );
}
