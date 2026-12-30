"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n";
import { saveLocalTournament } from "@/lib/local-tournaments";
import { formatDurationHuman } from "@/lib/tournament-logic";
import { canMoveBreak, canToggleAddOnBreak, moveBreak, setAddOnBreak } from "@/lib/level-order";

type LevelRow = {
  key: string;
  isBreak: boolean;
  isAddOnBreak: boolean;
  smallBlind: number | "";
  bigBlind: number | "";
  ante: number | "";
  durationMinutes: number | "";
  breakLabel: string;
};

type PrizeRow = {
  key: string;
  percentage: number | "";
};

const CURRENCIES = ["MXN", "USD", "EUR", "GBP", "CAD", "ARS", "COP", "CLP", "BRL"];

let keyCounter = 0;
function nextKey() {
  keyCounter += 1;
  return `k${keyCounter}`;
}

function defaultLevels(): LevelRow[] {
  const blinds = [
    [25, 50],
    [50, 100],
    [75, 150],
    [100, 200],
    [150, 300],
  ];
  return blinds.map(([sb, bb]) => ({
    key: nextKey(),
    isBreak: false,
    isAddOnBreak: false,
    smallBlind: sb,
    bigBlind: bb,
    ante: 0,
    durationMinutes: 15,
    breakLabel: "",
  }));
}

export default function NewTournamentPage() {
  const { t, lang } = useI18n();
  const router = useRouter();

  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("MXN");
  const [language, setLanguage] = useState(lang);
  const [buyIn, setBuyIn] = useState<number | "">(500);
  const [startingStack, setStartingStack] = useState<number | "">(10000);

  const [allowRebuy, setAllowRebuy] = useState(true);
  const [rebuyPrice, setRebuyPrice] = useState<number | "">(500);
  const [rebuyStack, setRebuyStack] = useState<number | "">(10000);
  const [maxRebuys, setMaxRebuys] = useState<number | "">("");

  const [allowAddOn, setAllowAddOn] = useState(false);
  const [addOnPrice, setAddOnPrice] = useState<number | "">(500);
  const [addOnStack, setAddOnStack] = useState<number | "">(15000);

  const [feeEnabled, setFeeEnabled] = useState(false);
  const [feeMode, setFeeMode] = useState<"percentage" | "fixed">("percentage");
  const [feeValue, setFeeValue] = useState<number | "">(0);
  const [feeAppliesToRebuyAddOn, setFeeAppliesToRebuyAddOn] = useState(false);

  const [levels, setLevels] = useState<LevelRow[]>(defaultLevels());
  const [linkDurations, setLinkDurations] = useState(false);
  const [prizes, setPrizes] = useState<PrizeRow[]>([
    { key: nextKey(), percentage: 50 },
    { key: nextKey(), percentage: 30 },
    { key: nextKey(), percentage: 20 },
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalPrizePct = useMemo(
    () => prizes.reduce((sum, p) => sum + (typeof p.percentage === "number" ? p.percentage : 0), 0),
    [prizes]
  );

  const totalLevelMinutes = useMemo(
    () => levels.reduce((sum, l) => sum + (typeof l.durationMinutes === "number" ? l.durationMinutes : 0), 0),
    [levels]
  );

  // Consecutive level numbering that skips breaks entirely (a break never
  // consumes a number, so the next blind level continues the sequence).
  const levelNumbers = useMemo(() => {
    let counter = 0;
    return levels.map((l) => {
      if (l.isBreak) return null;
      counter += 1;
      return counter;
    });
  }, [levels]);

  function updateLevel(key: string, patch: Partial<LevelRow>) {
    setLevels((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function updateLevelDuration(key: string, durationMinutes: number | "") {
    if (linkDurations) {
      // "Edit together" mode: this one change applies to every level and break.
      setLevels((prev) => prev.map((l) => ({ ...l, durationMinutes })));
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
    setLevels((prev) => prev.filter((l) => l.key !== key));
  }

  function moveBreakRow(key: string, direction: -1 | 1) {
    setLevels((prev) => moveBreak(prev, key, direction));
  }

  function toggleAddOnBreak(key: string, checked: boolean) {
    setLevels((prev) =>
      setAddOnBreak(
        prev,
        key,
        checked,
        false,
        lang === "es" ? "Descanso de add-on" : "Add-on Break",
        lang === "es" ? "Descanso" : "Break"
      )
    );
  }

  // Turning the add-on off also drops the Add-on Break mark (it needs the add-on).
  function changeAllowAddOn(checked: boolean) {
    setAllowAddOn(checked);
    if (checked) return;
    setLevels((prev) => {
      const marked = prev.find((l) => l.isAddOnBreak);
      return marked
        ? setAddOnBreak(
            prev,
            marked.key,
            false,
            false,
            lang === "es" ? "Descanso de add-on" : "Add-on Break",
            lang === "es" ? "Descanso" : "Break"
          )
        : prev;
    });
  }

  function addPrize() {
    setPrizes((prev) => [...prev, { key: nextKey(), percentage: 0 }]);
  }

  function updatePrize(key: string, percentage: number | "") {
    setPrizes((prev) => prev.map((p) => (p.key === key ? { ...p, percentage } : p)));
  }

  function removePrize(key: string) {
    setPrizes((prev) => prev.filter((p) => p.key !== key));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        name,
        language,
        currency,
        buyIn: Number(buyIn) || 0,
        startingStack: Number(startingStack) || 0,
        allowRebuy,
        rebuyPrice: allowRebuy ? Number(rebuyPrice) || 0 : null,
        rebuyStack: allowRebuy ? Number(rebuyStack) || 0 : null,
        maxRebuys: allowRebuy && maxRebuys !== "" ? Number(maxRebuys) : null,
        allowAddOn,
        addOnPrice: allowAddOn ? Number(addOnPrice) || 0 : null,
        addOnStack: allowAddOn ? Number(addOnStack) || 0 : null,
        feeMode: feeEnabled ? feeMode : "none",
        feeValue: feeEnabled ? Number(feeValue) || 0 : 0,
        feeAppliesToRebuyAddOn: feeEnabled ? feeAppliesToRebuyAddOn : false,
        levels: levels.map((l, idx) => ({
          order: idx,
          isBreak: l.isBreak,
          isAddOnBreak: allowAddOn && l.isBreak && l.isAddOnBreak,
          smallBlind: l.isBreak ? null : Number(l.smallBlind) || 0,
          bigBlind: l.isBreak ? null : Number(l.bigBlind) || 0,
          ante: l.isBreak ? null : Number(l.ante) || 0,
          durationMinutes: Number(l.durationMinutes) || 1,
          breakLabel: l.isBreak ? l.breakLabel || "Descanso" : null,
        })),
        prizes: prizes.map((p, idx) => ({
          position: idx + 1,
          percentage: Number(p.percentage) || 0,
        })),
      };

      const res = await fetch("/api/tournaments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t("wizard_error_generic"));

      saveLocalTournament({
        id: json.id,
        name: json.name,
        adminToken: json.adminToken,
        createdAt: new Date().toISOString(),
      });

      router.push(`/tournaments/${json.id}/admin?admin=${json.adminToken}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("wizard_error_generic"));
      setSubmitting(false);
    }
  }

  const inputClass =
    "w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-white placeholder-neutral-500 focus:border-emerald-500 focus:outline-none";
  const labelClass = "block text-sm font-medium text-neutral-300 mb-1";
  const sectionClass = "rounded-2xl border border-neutral-800 bg-neutral-900/50 p-6";

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-bold text-white mb-6">{t("wizard_title")}</h1>

      <form onSubmit={handleSubmit} className="space-y-6">
        <section className={sectionClass}>
          <h2 className="text-lg font-semibold text-white mb-4">{t("wizard_section_general")}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className={labelClass}>{t("wizard_name")}</label>
              <input
                className={inputClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("wizard_name_placeholder")}
                required
              />
            </div>
            <div>
              <label className={labelClass}>{t("wizard_currency")}</label>
              <select className={inputClass} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>{t("wizard_language")}</label>
              <select
                className={inputClass}
                value={language}
                onChange={(e) => setLanguage(e.target.value as "es" | "en")}
              >
                <option value="es">Español</option>
                <option value="en">English</option>
              </select>
            </div>
          </div>
        </section>

        <section className={sectionClass}>
          <h2 className="text-lg font-semibold text-white mb-4">{t("wizard_section_entries")}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={labelClass}>{t("wizard_buyIn")}</label>
              <input
                type="number"
                min={0}
                className={inputClass}
                value={buyIn}
                onChange={(e) => setBuyIn(e.target.value === "" ? "" : Number(e.target.value))}
              />
            </div>
            <div>
              <label className={labelClass}>{t("wizard_startingStack")}</label>
              <input
                type="number"
                min={0}
                className={inputClass}
                value={startingStack}
                onChange={(e) => setStartingStack(e.target.value === "" ? "" : Number(e.target.value))}
              />
            </div>
          </div>

          <div className="mt-5 rounded-xl border border-neutral-800 p-4">
            <label className="flex items-center gap-2 text-white font-medium">
              <input type="checkbox" checked={allowRebuy} onChange={(e) => setAllowRebuy(e.target.checked)} />
              {t("wizard_allowRebuy")}
            </label>
            {allowRebuy && (
              <div className="mt-3 grid gap-4 sm:grid-cols-3">
                <div>
                  <label className={labelClass}>{t("wizard_rebuyPrice")}</label>
                  <input
                    type="number"
                    min={0}
                    className={inputClass}
                    value={rebuyPrice}
                    onChange={(e) => setRebuyPrice(e.target.value === "" ? "" : Number(e.target.value))}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t("wizard_rebuyStack")}</label>
                  <input
                    type="number"
                    min={0}
                    className={inputClass}
                    value={rebuyStack}
                    onChange={(e) => setRebuyStack(e.target.value === "" ? "" : Number(e.target.value))}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t("wizard_maxRebuys")}</label>
                  <input
                    type="number"
                    min={0}
                    className={inputClass}
                    value={maxRebuys}
                    onChange={(e) => setMaxRebuys(e.target.value === "" ? "" : Number(e.target.value))}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 rounded-xl border border-neutral-800 p-4">
            <label className="flex items-center gap-2 text-white font-medium">
              <input type="checkbox" checked={allowAddOn} onChange={(e) => changeAllowAddOn(e.target.checked)} />
              {t("wizard_allowAddOn")}
            </label>
            {allowAddOn && (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelClass}>{t("wizard_addOnPrice")}</label>
                  <input
                    type="number"
                    min={0}
                    className={inputClass}
                    value={addOnPrice}
                    onChange={(e) => setAddOnPrice(e.target.value === "" ? "" : Number(e.target.value))}
                  />
                </div>
                <div>
                  <label className={labelClass}>{t("wizard_addOnStack")}</label>
                  <input
                    type="number"
                    min={0}
                    className={inputClass}
                    value={addOnStack}
                    onChange={(e) => setAddOnStack(e.target.value === "" ? "" : Number(e.target.value))}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 rounded-xl border border-neutral-800 p-4">
            <label className="flex items-center gap-2 text-white font-medium">
              <input type="checkbox" checked={feeEnabled} onChange={(e) => setFeeEnabled(e.target.checked)} />
              {t("settings_fee_enable")}
            </label>
            <p className="mt-1 text-xs text-neutral-500">{t("settings_fee_hint")}</p>
            {feeEnabled && (
              <div className="mt-3 space-y-3">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setFeeMode("percentage")}
                    className={`rounded-lg border px-3 py-1.5 text-sm transition-colors ${
                      feeMode === "percentage"
                        ? "border-emerald-500 bg-emerald-500/10 text-white"
                        : "border-neutral-700 text-neutral-300 hover:border-neutral-500"
                    }`}
                  >
                    {t("settings_fee_mode_percentage")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeeMode("fixed")}
                    className={`rounded-lg border px-3 py-1.5 text-sm transition-colors ${
                      feeMode === "fixed"
                        ? "border-emerald-500 bg-emerald-500/10 text-white"
                        : "border-neutral-700 text-neutral-300 hover:border-neutral-500"
                    }`}
                  >
                    {t("settings_fee_mode_fixed")}
                  </button>
                </div>
                <div>
                  <label className={labelClass}>
                    {feeMode === "percentage" ? t("settings_fee_value_percentage") : t("settings_fee_value_fixed")}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={feeMode === "percentage" ? 100 : undefined}
                    className={inputClass}
                    value={feeValue}
                    onChange={(e) => setFeeValue(e.target.value === "" ? "" : Number(e.target.value))}
                  />
                  {feeMode === "fixed" && (
                    <p className="mt-1 text-xs text-neutral-500">{t("settings_fee_value_fixed_hint")}</p>
                  )}
                </div>
                <label className="flex items-center gap-2 text-sm text-neutral-300">
                  <input
                    type="checkbox"
                    checked={feeAppliesToRebuyAddOn}
                    onChange={(e) => setFeeAppliesToRebuyAddOn(e.target.checked)}
                  />
                  {t("settings_fee_applies_rebuy_addon")}
                </label>
              </div>
            )}
          </div>
        </section>

        <section className={sectionClass}>
          <div className="flex items-center justify-between mb-1">
            <h2 className="text-lg font-semibold text-white">{t("wizard_section_levels")}</h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setLinkDurations((v) => !v)}
                title={t("wizard_level_link_duration_hint")}
                aria-pressed={linkDurations}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  linkDurations
                    ? "bg-emerald-600 text-white hover:bg-emerald-500"
                    : "border border-neutral-700 text-neutral-200 hover:border-neutral-500"
                }`}
              >
                🔗 {t("wizard_level_link_duration")}
              </button>
              <button type="button" onClick={addLevel} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500">
                {t("wizard_level_add")}
              </button>
              <button type="button" onClick={addBreak} className="rounded-lg border border-neutral-700 px-3 py-1.5 text-sm text-neutral-200 hover:border-neutral-500">
                {t("wizard_level_add_break")}
              </button>
            </div>
          </div>
          <p className="mb-3 text-sm text-neutral-400">
            {t("wizard_level_total_time", { time: formatDurationHuman(totalLevelMinutes, lang) })}
          </p>
          {linkDurations && (
            <p className="mb-3 text-xs text-emerald-400">{t("wizard_level_link_duration_hint")}</p>
          )}

          <div className="space-y-3">
            {levels.map((l, idx) => (
              <div
                key={l.key}
                className={`rounded-xl border p-3 ${l.isBreak ? "border-amber-700/60 bg-amber-900/10" : "border-neutral-800"}`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-neutral-300">
                    {l.isBreak ? t("wizard_level_break") : t("wizard_level_number", { n: levelNumbers[idx] ?? idx + 1 })}
                  </span>
                  <div className="flex items-center gap-3">
                    {l.isBreak && (
                      <span className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveBreakRow(l.key, -1)}
                          disabled={!canMoveBreak(levels, l.key, -1)}
                          aria-label={t("wizard_level_move_up")}
                          title={t("wizard_level_move_up")}
                          className="rounded-md border border-neutral-700 px-2 py-0.5 text-xs text-neutral-300 hover:border-accent-500 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-neutral-700"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          onClick={() => moveBreakRow(l.key, 1)}
                          disabled={!canMoveBreak(levels, l.key, 1)}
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
                </div>
                {l.isBreak ? (
                  <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelClass}>{t("wizard_level_break_label")}</label>
                      <input
                        className={inputClass}
                        value={l.breakLabel}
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
                        disabled={!canToggleAddOnBreak(levels, l.key) || !allowAddOn}
                        onChange={(e) => toggleAddOnBreak(l.key, e.target.checked)}
                      />
                      <span>
                        {t("level_addon_break_label")}
                        <span className="block text-neutral-500">
                          {allowAddOn ? t("level_addon_break_hint") : t("level_addon_break_needs_addon")}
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
                        onChange={(e) =>
                          updateLevelDuration(l.key, e.target.value === "" ? "" : Number(e.target.value))
                        }
                      />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
          <p className="mt-3 text-sm text-neutral-400">
            {t("wizard_level_total_time", { time: formatDurationHuman(totalLevelMinutes, lang) })}
          </p>
        </section>

        <section className={sectionClass}>
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-lg font-semibold text-white">{t("wizard_section_prizes")}</h2>
            <button type="button" onClick={addPrize} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500">
              {t("wizard_prize_add")}
            </button>
          </div>
          <p className="text-sm text-neutral-400 mb-4">{t("wizard_prizes_hint")}</p>

          <div className="space-y-2">
            {prizes.map((p, idx) => (
              <div key={p.key} className="flex items-center gap-3">
                <span className="w-24 text-sm text-neutral-300">{t("wizard_prize_position", { n: idx + 1 })}</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  className={inputClass}
                  value={p.percentage}
                  onChange={(e) => updatePrize(p.key, e.target.value === "" ? "" : Number(e.target.value))}
                />
                <span className="text-neutral-400">%</span>
                <button
                  type="button"
                  onClick={() => removePrize(p.key)}
                  className="text-xs text-neutral-500 hover:text-red-400"
                >
                  {t("wizard_level_remove")}
                </button>
              </div>
            ))}
          </div>

          <p className={`mt-3 text-sm ${totalPrizePct === 100 ? "text-emerald-400" : "text-amber-400"}`}>
            {t("wizard_prize_total")}: {totalPrizePct}%{totalPrizePct !== 100 ? ` — ${t("wizard_prize_total_warning")}` : ""}
          </p>
        </section>

        {error && <p className="text-red-400 text-sm">{error}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-emerald-600 px-6 py-3 font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 transition-colors"
        >
          {submitting ? t("wizard_submitting") : t("wizard_submit")}
        </button>
      </form>
    </div>
  );
}
