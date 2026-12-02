import type { OpportunityItem } from "./types";

function normalizeKey(title: string, org: string): string {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  return `${norm(title)}::${norm(org)}`;
}

function infoRichness(item: OpportunityItem): number {
  let score = item.fit_score;
  if (item.deadline_iso) score += 5;
  if (item.stipend_or_prize) score += 3;
  if (item.evidence) score += 2;
  if (item.why_it_fits) score += 1;
  score += Math.min(3, item.keyword_matches.length);
  return score;
}

export function validateAndRankOpportunities(
  items: OpportunityItem[],
  todayIso: string
): { opportunities: OpportunityItem[]; droppedExpiredCount: number } {
  let droppedExpiredCount = 0;

  // 1. Drop expired items (deadline_iso < todayIso)
  const active: OpportunityItem[] = [];
  for (const item of items) {
    if (item.deadline_iso && item.deadline_iso < todayIso) {
      droppedExpiredCount++;
      continue;
    }
    active.push({
      ...item,
      deadline_text: item.deadline_iso
        ? item.deadline_text
        : "Deadline not listed - check link",
    });
  }

  // 2. Dedupe by normalized title + organization (keep the one with more info)
  const dedupedMap = new Map<string, OpportunityItem>();
  for (const item of active) {
    const key = normalizeKey(item.title, item.organization);
    const existing = dedupedMap.get(key);
    if (!existing || infoRichness(item) > infoRichness(existing)) {
      dedupedMap.set(key, item);
    }
  }

  // 3. Sort by fit_score desc, then nearest deadline_iso (nulls last)
  const ranked = Array.from(dedupedMap.values()).sort((a, b) => {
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
    opportunities: ranked.slice(0, 30),
    droppedExpiredCount,
  };
}
