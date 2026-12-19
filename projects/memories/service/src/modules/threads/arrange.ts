// Only type imports, so the spec can run this file on Node's type stripping.
import type { ThreadItemRole } from '@projects/memories-contracts';

/** An item's place in a thread. */
export type Placement = {
  itemId: string;
  role: ThreadItemRole;
  position: number;
};

/** A thread's items in the order asked for. Each list is a role's. */
export type Arrangement = { screenshots: string[]; context: string[] };

/**
 * Where a thread's items go to match `wanted`: what it lists first, in its order and with that role,
 * then the rest of each role's as they were. IDs that aren't in the thread are skipped, and one listed
 * twice goes where it's first.
 */
export function arrange(
  current: readonly Placement[],
  wanted: Arrangement,
): Placement[] {
  const left = new Map(current.map((item) => [item.itemId, item]));
  const take = (itemIds: string[]) =>
    itemIds.filter((itemId) => left.delete(itemId));
  const listed = {
    screenshot: take(wanted.screenshots),
    context: take(wanted.context),
  };
  const rest = [...left.values()].sort((a, b) => a.position - b.position);
  return (['screenshot', 'context'] as const).flatMap((role) =>
    [
      ...listed[role],
      ...rest.filter((item) => item.role === role).map((item) => item.itemId),
    ].map((itemId, position) => ({ itemId, role, position })),
  );
}

/** Names as given, without blanks, or any given twice (in any case). */
export function cleanPeople(names: readonly string[]): string[] {
  const seen = new Set<string>();
  return names
    .map((name) => name.trim())
    .filter((name) => {
      const key = name.toLowerCase();
      if (!name || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
