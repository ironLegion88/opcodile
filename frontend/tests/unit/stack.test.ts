import { describe, expect, it } from 'vitest';
import { stackRows } from '@/lib/stack';

const START = 0x7fffeffc;

describe('the rows of the Stack tab', () => {
  it('go from the top of the stack to four words below the pointer', () => {
    expect(stackRows(START, START)).toEqual({ oldest: [0, 1, 2, 3, 4].map((n) => START - 4 * n), leftOut: 0, newest: [] });
    expect(stackRows(START, START - 8).oldest).toHaveLength(7);
  });

  it('leave out the middle only when there are more than 48, and lose no word without saying so', () => {
    expect(stackRows(START, START - 4 * 43)).toMatchObject({ leftOut: 0, newest: [] });
    for (const words of [44, 45, 80, 1000, 250_000]) {
      const sp = START - 4 * words, { oldest, leftOut, newest } = stackRows(START, sp);
      expect(oldest.length + newest.length).toBe(48);
      expect(oldest[0]).toBe(START);
      expect(newest).toContain(sp);
      expect(newest.at(-1)).toBe(sp - 16);
      expect((oldest.at(-1)! - newest[0]) / 4 - 1).toBe(leftOut);
    }
  });

  it('survive any number in the register', () => {
    for (const sp of [0, 1, 3, 4, 0x1001_0002, START + 2, START + 4, 0x8000_0000, 0xffff_ffff]) {
      const { oldest, newest } = stackRows(START, sp);
      expect(oldest.length + newest.length).toBeLessThanOrEqual(48);
      expect([...oldest, ...newest].filter((a) => a < 0 || a % 4)).toEqual([]);
    }
  });
});
