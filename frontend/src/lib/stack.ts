/** The rows of the Stack tab, as addresses from the top of the stack down. */
export interface StackRows { oldest: number[]; leftOut: number; newest: number[] }

/** So many words are shown at most, and so many of them around the pointer if the stack has more. */
const MOST = 48, ABOVE = 31, BELOW = 4;

/**
 * The words from the one at `start`, where the stack begins, down to just below the pointer. If they are too many, the
 * middle is left out, because most happens at the pointer. The simulator's state holds all of these words.
 */
export function stackRows(start: number, pointer: number): StackRows {
  const down = (from: number, count: number) => Array.from({ length: Math.max(0, count) }, (_, i) => from - 4 * i);
  const at = pointer - (pointer % 4), all = (start - at) / 4 + 1 + BELOW;
  // A program can put any number into the register, and below address 0 there is nothing to show
  if (at < 4 * BELOW) return { oldest: down(start, MOST - ABOVE - BELOW), leftOut: 0, newest: [] };
  if (all <= MOST) return { oldest: down(start, all), leftOut: 0, newest: [] };
  const newest = down(at + 4 * (ABOVE - 1), ABOVE + BELOW), oldest = down(start, MOST - newest.length);
  return { oldest, leftOut: all - MOST, newest };
}
