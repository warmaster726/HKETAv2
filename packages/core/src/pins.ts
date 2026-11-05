import type { Pin } from "./types.js";

/**
 * The order of the saved-lines board.
 *
 * A pin was listed by `createdAt`, which meant the board could only ever grow downwards: the
 * line a rider checks every morning sat wherever they happened to save it first, and there was
 * no way to put it on top. `order` is that missing piece — an explicit position, written when
 * the rider moves a row.
 *
 * Both fields are needed rather than one:
 *
 *   `order`      what the rider chose. Set when a row is moved, and when a row is saved (to the
 *                end, so a new pin still lands at the bottom the way it always did).
 *   `createdAt`  the tie-break, and the whole ordering for every pin saved before `order`
 *                existed. Those pins keep the order they were saved in until the board is
 *                rearranged once, at which point every row gets a number.
 *
 * Sorting here rather than in the database is deliberate: the board holds a handful of rows,
 * the numbers only have to be unique within that list, and an IndexedDB schema version is a
 * migration every user pays for. `pins.toArray()` plus this function is one line and no
 * migration.
 */
export function orderPins(pins: readonly Pin[]): Pin[] {
  return [...pins].sort((a, b) => {
    const ao = typeof a.order === "number" ? a.order : Number.POSITIVE_INFINITY;
    const bo = typeof b.order === "number" ? b.order : Number.POSITIVE_INFINITY;
    if (ao !== bo) return ao - bo;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    // Two pins can share a timestamp (both saved in the same millisecond); the id keeps the
    // list stable so a re-render cannot shuffle two rows that were never moved.
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * Move one saved line to a new position, and renumber the board from zero.
 *
 * Returns the whole list rather than the moved row, because the numbers have to stay dense: a
 * list that keeps its old numbers and inserts a fractional or duplicated one drifts out of
 * order the moment two edits interleave or a legacy pin (no number at all) is involved.
 * Renumbering every row on every move makes the stored order exactly the visible order, and the
 * cost is a handful of tiny writes.
 *
 * `toIndex` is clamped, so a caller dragging past either end lands at that end rather than
 * vanishing. An id that is not on the board leaves the list as it is — moving something that
 * was removed on another tab should not renumber anything.
 */
export function movePin(pins: readonly Pin[], id: string, toIndex: number): Pin[] {
  const ordered = orderPins(pins);
  const from = ordered.findIndex((pin) => pin.id === id);
  if (from === -1) return ordered;
  const to = Math.max(0, Math.min(ordered.length - 1, Math.trunc(toIndex)));
  if (to === from) return ordered;
  const next = [...ordered];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next.map((pin, index) => ({ ...pin, order: index }));
}

/**
 * Add a line to the board, at the end, and renumber.
 *
 * The end is where a saved line has always gone — saving one should not disturb the order a
 * rider has already arranged. Renumbering the whole list is what makes that true even on a board
 * of pins saved before `order` existed: those carry no number at all, sort last, and would sort
 * *after* a new pin numbered 0. Giving every row its position once settles it.
 */
export function appendPin(pins: readonly Pin[], pin: Pin): Pin[] {
  const ordered = orderPins(pins);
  const next = [...ordered, pin];
  return next.map((row, index) => ({ ...row, order: index }));
}
