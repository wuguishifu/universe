// Pure, with no imports, so `node --test` can load it on Node's type stripping.

export type SampleCut = {
  cutId: string;
  game: string | null;
  /** Cut by its owner in the editor rather than by the pipeline. */
  byHand: boolean;
};

/**
 * Picks `limit` cuts that cover as much as possible: one at a time from each game in turn, with
 * cuts made by hand apart from the pipeline's, so a game with thousands doesn't crowd out the rest.
 * The same cuts come back for the same input, so a second run carries on from the first.
 */
export function spreadSample(cuts: SampleCut[], limit: number): string[] {
  const groups = new Map<string, string[]>();
  for (const { cutId, game, byHand } of cuts) {
    const key = JSON.stringify([game, byHand]);
    const group = groups.get(key);
    if (group) group.push(cutId);
    else groups.set(key, [cutId]);
  }
  const picked: string[] = [];
  for (let round = 0; picked.length < limit; round++) {
    let any = false;
    for (const group of groups.values()) {
      const cutId = group[round];
      if (cutId === undefined) continue;
      any = true;
      picked.push(cutId);
      if (picked.length === limit) break;
    }
    if (!any) break;
  }
  return picked;
}
