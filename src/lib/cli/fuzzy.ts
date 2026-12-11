/**
 * Pure fuzzy-matching utilities for CLI command, subcommand, resource, action,
 * and option suggestions.
 */

export interface FuzzyCandidate<T> {
  item: T;
  terms: readonly string[];
}

export interface FuzzyMatch<T> {
  item: T;
  score: number;
}

/**
 * Optimal string alignment (restricted Damerau-Levenshtein) distance so
 * adjacent character transpositions (e.g. `logn` -> `login`, `reboto` -> `reboot`)
 * count as a single edit.
 */
export function damerauDistance(left: string, right: string): number {
  const m = left.length;
  const n = right.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      let best = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = best;
    }
  }
  return dp[m][n];
}

function splitTokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[.\-_\s]+/)
    .filter(Boolean);
}

function subsequenceScore(query: string, target: string): number {
  if (query.length < 3 || query.length > target.length) return 0;
  let qi = 0;
  let firstMatch = -1;
  let lastMatch = -1;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) {
      if (firstMatch === -1) firstMatch = ti;
      lastMatch = ti;
      qi++;
    }
  }
  if (qi < query.length) return 0;
  const span = lastMatch - firstMatch + 1;
  const density = query.length / span;
  const coverage = query.length / target.length;
  return 0.42 + 0.2 * density + 0.12 * coverage;
}

function singleTermScore(query: string, target: string): number {
  const q = query.toLowerCase().trim();
  const t = target.toLowerCase().trim();
  if (!q || !t) return 0;
  if (q === t) return 1;

  let best = 0;

  if (t.startsWith(q)) {
    best = Math.max(best, 0.88 + 0.1 * (q.length / t.length));
  }

  if (q.length >= 3 && t.includes(q)) {
    best = Math.max(best, 0.72 + 0.1 * (q.length / t.length));
  }

  const maxLen = Math.max(q.length, t.length, 1);
  const editScore = 1 - damerauDistance(q, t) / maxLen;
  best = Math.max(best, editScore);

  const targetTokens = splitTokens(t);
  const queryTokens = splitTokens(q);

  if (queryTokens.length === 1) {
    const qTok = queryTokens[0];
    for (const tTok of targetTokens) {
      if (tTok === qTok) {
        best = Math.max(best, 0.86);
      } else if (tTok.startsWith(qTok) && qTok.length >= 2) {
        best = Math.max(best, 0.78 + 0.06 * (qTok.length / tTok.length));
      } else if (qTok.length >= 3) {
        const tokEdit = 1 - damerauDistance(qTok, tTok) / Math.max(qTok.length, tTok.length, 1);
        if (tokEdit >= 0.65) {
          best = Math.max(best, tokEdit * 0.82);
        }
      }
    }
  } else if (queryTokens.length > 1 && targetTokens.length >= queryTokens.length) {
    // Score multi-word / multi-segment queries (e.g. "update start" vs "updates start").
    let tokenSum = 0;
    let matchedCount = 0;
    for (let i = 0; i < queryTokens.length; i++) {
      const qTok = queryTokens[i];
      let tokBest = 0;
      for (const tTok of targetTokens) {
        if (tTok === qTok) {
          tokBest = 1;
          break;
        }
        const s = Math.max(
          tTok.startsWith(qTok) ? 0.88 : 0,
          1 - damerauDistance(qTok, tTok) / Math.max(qTok.length, tTok.length, 1)
        );
        if (s > tokBest) tokBest = s;
      }
      if (tokBest >= 0.55) matchedCount++;
      tokenSum += tokBest;
    }
    if (matchedCount === queryTokens.length) {
      const avg = tokenSum / queryTokens.length;
      best = Math.max(best, avg * 0.96);
    }
  }

  best = Math.max(best, subsequenceScore(q, t));
  return best;
}

/**
 * Compute a normalized similarity score in `[0, 1]` between `query` and `target`.
 */
export function fuzzyScore(query: string, target: string): number {
  return singleTermScore(query, target);
}

/**
 * Rank candidates by best fuzzy score across their searchable `terms`,
 * returning up to `limit` (default 3) matches meeting `minScore` (default 0.48).
 */
export function rankFuzzyMatches<T>(
  query: string,
  candidates: readonly FuzzyCandidate<T>[],
  options: {
    limit?: number;
    minScore?: number;
    tieBreak?: (a: T, b: T) => number;
  } = {}
): FuzzyMatch<T>[] {
  const { limit = 3, minScore = 0.48, tieBreak } = options;
  const q = query.trim();
  if (!q) return [];

  const scored: FuzzyMatch<T>[] = [];
  for (const candidate of candidates) {
    let best = 0;
    for (const term of candidate.terms) {
      const s = singleTermScore(q, term);
      if (s > best) best = s;
    }
    if (best >= minScore) {
      scored.push({ item: candidate.item, score: best });
    }
  }

  scored.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-6) return b.score - a.score;
    return tieBreak ? tieBreak(a.item, b.item) : 0;
  });

  return scored.slice(0, limit);
}
