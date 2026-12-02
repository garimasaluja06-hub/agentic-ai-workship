import type { Opportunity } from "@/lib/types";

function normalizeKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function infoScore(item: Opportunity): number {
  let score = 0;
  if (item.deadline_iso) score += 3;
  if (item.deadline_text) score += 1;
  if (item.stipend_or_prize) score += 2;
  if (item.evidence) score += 1;
  if (item.eligibility) score += 1;
  score += Math.min(item.keyword_matches.length, 4);
  return score;
}

export function validateAndRankOpportunities(
  items: Opportunity[],
  todayIso: string
): { ranked: Opportunity[]; droppedExpiredCount: number } {
  let droppedExpiredCount = 0;
  const active: Opportunity[] = [];

  for (const item of items) {
    if (item.deadline_iso && item.deadline_iso < todayIso) {
      droppedExpiredCount++;
      continue;
    }

    const normalized: Opportunity = {
      ...item,
      deadline_text:
        item.deadline_iso === null
          ? "Deadline not listed - check link"
          : item.deadline_text || item.deadline_iso,
    };
    active.push(normalized);
  }

  // Dedupe by normalized title + organization, keeping the one with more info
  const dedupedMap = new Map<string, Opportunity>();
  for (const item of active) {
    const key = `${normalizeKey(item.title)}::${normalizeKey(item.organization)}`;
    const existing = dedupedMap.get(key);
    if (!existing || infoScore(item) > infoScore(existing)) {
      dedupedMap.set(key, item);
    }
  }

  const deduped = Array.from(dedupedMap.values());

  // Sort by fit_score desc, then nearest deadline (nulls last)
  deduped.sort((a, b) => {
    if (b.fit_score !== a.fit_score) {
      return b.fit_score - a.fit_score;
    }
    if (a.deadline_iso && b.deadline_iso) {
      return a.deadline_iso.localeCompare(b.deadline_iso);
    }
    if (a.deadline_iso && !b.deadline_iso) return -1;
    if (!a.deadline_iso && b.deadline_iso) return 1;
    return 0;
  });

  return {
    ranked: deduped.slice(0, 30),
    droppedExpiredCount,
  };
}
