"use client";

import { useEffect, useRef } from "react";
import { useI18n } from "@/lib/i18n";
import { formatCurrency } from "@/lib/tournament-logic";

/**
 * "Talking host": speaks the tournament's milestones aloud using the
 * browser's built-in speech synthesis (Web Speech API) — no external TTS
 * service, no audio backend. Only active while the tournament's
 * `narratorEnabled` setting is on.
 *
 * Narrates exactly: level/blind changes, the start of a break, the end of a
 * break (folded into that level's announcement, since both happen at the
 * same currentLevelIndex transition), and the tournament winner.
 * Eliminations and the bubble are intentionally NOT narrated (out of scope
 * for this first version).
 *
 * Mounted independently on both the public display and the admin panel —
 * each surface speaks on its own; this hook doesn't coordinate between them.
 */
export function useNarrator(data: any) {
  const { t, lang } = useI18n();
  const initialized = useRef(false);
  const lastLevelIndex = useRef<number | null>(null);
  const wasBreak = useRef(false);
  const wasFinished = useRef(false);

  useEffect(() => {
    if (!data || !data.narratorEnabled) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    const levels: any[] = data.levels ?? [];
    const currentLevel = levels[data.currentLevelIndex];
    const isBreakNow = !!currentLevel?.isBreak;

    // First poll after mount: just record where we are, don't narrate — a
    // display opened mid-tournament shouldn't replay history (same guard as
    // useEliminationQueue uses for players already eliminated on load).
    if (!initialized.current) {
      lastLevelIndex.current = data.currentLevelIndex;
      wasBreak.current = isBreakNow;
      wasFinished.current = data.status === "finished";
      initialized.current = true;
      return;
    }

    const phrases: string[] = [];

    if (currentLevel && data.currentLevelIndex !== lastLevelIndex.current) {
      const cameFromBreak = wasBreak.current;
      if (isBreakNow) {
        phrases.push(
          t("narrator_break_start", {
            label: currentLevel.breakLabel || t("display_break"),
            minutes: currentLevel.durationMinutes,
          })
        );
      } else {
        const levelNumber = 1 + levels.slice(0, data.currentLevelIndex).filter((l) => !l.isBreak).length;
        const vars = {
          n: levelNumber,
          sb: currentLevel.smallBlind,
          bb: currentLevel.bigBlind,
          ante: currentLevel.ante,
        };
        const key = cameFromBreak
          ? currentLevel.ante
            ? "narrator_break_end_level_with_ante"
            : "narrator_break_end_level"
          : currentLevel.ante
          ? "narrator_level_with_ante"
          : "narrator_level";
        phrases.push(t(key as any, vars));
      }
      lastLevelIndex.current = data.currentLevelIndex;
      wasBreak.current = isBreakNow;
    }

    const justFinished = data.status === "finished" && !wasFinished.current;
    wasFinished.current = data.status === "finished";
    // Mirrors the winner-detection rule used on the public display: finished
    // + exactly one active player left is what means "we have a winner", as
    // opposed to a tournament that simply ran out of clock time.
    if (justFinished && data.stats?.activeCount === 1) {
      const winner = (data.players ?? []).find((p: any) => p.status === "active");
      if (winner) {
        const prizeAmount = (data.payouts ?? []).find((p: any) => p.position === 1)?.amount ?? 0;
        phrases.push(
          prizeAmount > 0
            ? t("narrator_winner_with_prize", {
                name: winner.name,
                prize: formatCurrency(prizeAmount, data.currency, "es-MX"),
              })
            : t("narrator_winner", { name: winner.name })
        );
      }
    }

    for (const phrase of phrases) {
      try {
        const utterance = new SpeechSynthesisUtterance(phrase);
        utterance.lang = lang === "es" ? "es-MX" : "en-US";
        window.speechSynthesis.speak(utterance);
      } catch {
        // Speech synthesis unsupported/blocked in this browser — narration
        // is best-effort and should never break the clock itself.
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, lang]);
}
