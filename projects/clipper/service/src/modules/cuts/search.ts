// Only type imports, so `node --test` can load it on Node's type stripping.
import type { SearchMatch } from '@projects/clipper-contracts';

/**
 * Reciprocal rank fusion's constant: a result's score from one list is 1 / (RRF_K + rank). The
 * usual 60 keeps the top few ranks from swamping agreement between the lists.
 */
export const RRF_K = 60;

/** Each list asks for this many times the results wanted, so fusing has room to reorder them. */
export const CANDIDATES_PER_RESULT = 2;

/** The instruction every search query is embedded with; cuts are embedded without one. */
export const SEARCH_INSTRUCTION =
  'Given a search query, retrieve gameplay clips whose description matches it';

/**
 * How near in meaning (cosine distance) a match has to be to be called strong or good. Real
 * searches found the right cut from 0.27 to 0.49 away, and mostly wrong ones past 0.5.
 */
const STRONG_DISTANCE = 0.4;
const GOOD_DISTANCE = 0.5;

/** What to tell whoever's searching about a result, from how it was found. */
export function matchOf({
  inTitle,
  byWords,
  distance,
}: {
  /** Its title has the search in it as typed. */
  inTitle: boolean;
  /** Its title and description have the search's words. */
  byWords: boolean;
  /** How far in meaning it is; null if it has no vector, or the search doesn't. */
  distance: number | null;
}): SearchMatch {
  const away = distance ?? Infinity;
  if (inTitle || away <= STRONG_DISTANCE) return 'strong';
  if (byWords || away <= GOOD_DISTANCE) return 'good';
  return 'possible';
}

/** Whether a search has anything to embed: one of only punctuation is near everything. */
export function hasWords(q: string): boolean {
  return /[\p{L}\p{N}]/u.test(q);
}

/**
 * Merges best-first lists of IDs (from searches of the same cuts by different means) into one, by
 * reciprocal rank fusion: an ID scores 1 / (k + rank) in each list it's in, so one that several
 * lists rank well beats one that a single list ranks first. Ties go to the better best rank, then
 * to the earlier list.
 */
export function fuseRankings(
  lists: readonly (readonly string[])[],
  limit: number,
  k = RRF_K,
): string[] {
  const scored = new Map<
    string,
    { score: number; best: number; list: number }
  >();
  lists.forEach((ids, list) => {
    ids.forEach((id, index) => {
      const rank = index + 1;
      const entry = scored.get(id) ?? { score: 0, best: rank, list };
      entry.score += 1 / (k + rank);
      if (rank < entry.best) entry.best = rank;
      scored.set(id, entry);
    });
  });
  return [...scored]
    .sort(
      ([, a], [, b]) => b.score - a.score || a.best - b.best || a.list - b.list,
    )
    .slice(0, limit)
    .map(([id]) => id);
}

/** A vector in pgvector's text form (`[1,2,3]`), to cast to `halfvec` in SQL. */
export function toVectorLiteral(vector: readonly number[]): string {
  if (vector.length === 0) throw new Error('A vector needs at least one value');
  for (const value of vector) {
    if (!Number.isFinite(value)) throw new Error(`Vectors can't hold ${value}`);
  }
  return `[${vector.join(',')}]`;
}

/**
 * An `ILIKE` pattern that finds `text` anywhere, even inside a word, as find-in-page does. `%`,
 * `_` and `\` in it are matched as themselves.
 */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}
