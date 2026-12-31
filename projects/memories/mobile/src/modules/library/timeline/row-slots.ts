/**
 * Which of a few slots each row on screen is drawn in. A row that scrolls off gives its slot, and so its
 * views, to one that scrolls on: changing what a square shows is much quicker than making one.
 */
export class RowSlots {
  private slots = new Map<string, number>();

  /** A slot for each of these rows, by its key. One that was there already keeps its own. */
  public assign(keys: readonly string[]): ReadonlyMap<string, number> {
    const next = new Map<string, number>();
    const taken = new Set<number>();
    for (const key of keys) {
      const slot = this.slots.get(key);
      if (slot === undefined) continue;
      next.set(key, slot);
      taken.add(slot);
    }
    let free = 0;
    for (const key of keys) {
      if (next.has(key)) continue;
      while (taken.has(free)) free++;
      next.set(key, free);
      taken.add(free);
    }
    this.slots = next;
    return next;
  }
}
