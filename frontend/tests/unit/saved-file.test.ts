import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { challengeOf } from '@/isa';
import type { TestResult } from '@/lib/engine/types';
import { textIn, utf8In, withoutResult, withResult } from '@/lib/saved-file';

const sum = challengeOf('mips32/sum-array')!, timed = challengeOf('mips32/no-stalls')!;
const result = (status: TestResult['status'], instructions = 17, cycles = 30): TestResult =>
  ({ status, message: null, line: null, expected: null, actual: null, costs: status === 'not-built' ? null : { instructions, cycles, stalls: 0 }, goals: [] });
/** What tools/challenges.py is tested with. */
const SAVED = readFileSync(new URL('../../../backend/tests/saved_sum_array.s', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const SOURCE = SAVED.slice(0, SAVED.indexOf('# ---'));
const last = (text: string) => text.trimEnd().split('\n').at(-1);

describe('a program that is saved with its result', () => {
  it('is the file that the grading tool is tested with', () => {
    expect(withResult(SOURCE, sum, [result('passed', 16), result('passed'), result('passed', 4)])).toBe(SAVED.replace('17 instructions', '16 instructions'));
  });

  it('keeps its lines where they are, also without a last line end', () => {
    expect(withResult('nop', sum, [result('passed')]).split('\n').slice(0, 2)).toEqual(['nop', '# --- Opcodile result 1']);
  });

  it('says how many tests passed, and what the test of the goal cost', () => {
    expect(last(withResult('', sum, [result('passed'), result('failed'), result('failed')]))).toBe('# checked: 1 of 3 tests passed; 17 instructions');
    expect(last(withResult('', sum, [result('not-built')]))).toBe('# checked: 0 of 3 tests passed');
    expect(last(withResult('', timed, [result('passed', 1, 2), result('goal-missed', 3, 4444)]))).toBe('# checked: 1 of 2 tests passed; 4,444 cycles');
    expect(last(withResult('', timed, [result('failed', 1, 2)]))).toBe('# checked: 0 of 2 tests passed'); // the one of the goal was not run
  });
});

describe('a file that is opened', () => {
  it('gives the program back, and its challenge', () => {
    expect(withoutResult(SAVED)).toEqual({ source: SOURCE, challenge: 'mips32/sum-array' });
    expect(withoutResult(SAVED.replace(/\n/g, '\r\n'))).toEqual({ source: SOURCE, challenge: 'mips32/sum-array' });
    expect(withoutResult(SOURCE)).toEqual({ source: SOURCE, challenge: null });
  });

  it('loses nothing that somebody wrote behind the comments', () => {
    expect(withoutResult(`${SAVED}    nop\n# mine\n`)).toEqual({ source: `${SOURCE}    nop\n# mine\n`, challenge: 'mips32/sum-array' });
    const mine = '# Name: Ana\n# checked: twice, by me\n';
    expect(withoutResult(SAVED + mine)).toEqual({ source: SOURCE + mine, challenge: 'mips32/sum-array' });
    expect(withoutResult(SAVED.replace('# challenge', '# by: me\n# challenge'))).toEqual({ source: `${SOURCE}# by: me\n`, challenge: 'mips32/sum-array' });
  });

  it('keeps a line of the result that somebody has written a note on', () => {
    const [mark, named, checked] = SAVED.slice(SOURCE.length).trimEnd().split('\n');
    for (const note of [' (was 31 before I moved the branch)', ', by hand', '.']) {
      expect(withoutResult(SAVED.replace(checked, checked + note))).toEqual({ source: `${SOURCE}${checked}${note}\n`, challenge: 'mips32/sum-array' });
      expect(withoutResult(SAVED.replace(named, named + note))).toEqual({ source: `${SOURCE}${named}${note}\n`, challenge: 'mips32/sum-array' });
    }
    const own = SAVED.replace(mark, `${mark} (mine)`);
    expect(withoutResult(own)).toEqual({ source: own, challenge: null });
  });

  it('gives every program back that the page can save', () => {
    const results = [result('passed', 1, 1), result('goal-missed', 1234567, 7654321), result('not-built')];
    for (const entry of [sum, timed]) for (const a of results) for (const b of results) {
      expect(withoutResult(withResult(SOURCE, entry, [a, b])).source).toBe(SOURCE);
    }
  });

  it('is known by the last of several results', () => {
    const twice = SAVED + SAVED.replace('sum-array', 'swap');
    expect(withoutResult(twice)).toEqual({ source: SAVED + SOURCE, challenge: 'mips32/swap' });
  });

  it('stays as it is for a challenge that this page does not have, and for comments that only look like a result', () => {
    const other = SAVED.replace('sum-array', 'from-the-future');
    expect(withoutResult(other)).toEqual({ source: other, challenge: 'mips32/from-the-future' });
    for (const talk of ['# See the Opcodile result 1\nnop\n', '# --- Opcodile result 1\n# of what I did\n']) expect(withoutResult(talk)).toEqual({ source: talk, challenge: null });
  });

  it('can be for a challenge that only the caller has', () => {
    const own = SAVED.replace('sum-array', 'week-3');
    expect(withoutResult(own, (name) => name === 'mips32/week-3')).toEqual({ source: SOURCE, challenge: 'mips32/week-3' });
  });

  it('can be of an older editor, but must be text', () => {
    const bytes = (...b: number[]) => new Uint8Array(b).buffer;
    expect(textIn(bytes(0xEF, 0xBB, 0xBF, 0x61, 0xC3, 0xA9))).toBe('aé');
    expect(textIn(bytes(0x61, 0xE9))).toBe('aé');
    expect([utf8In(bytes(0xEF, 0xBB, 0xBF, 0x61, 0xC3, 0xA9)), utf8In(bytes(0x61, 0xE9))]).toEqual(['aé', null]);
    expect(textIn(bytes(0x50, 0x4B, 3, 4, 0))).toBeNull();
    expect(textIn(bytes(0xFF, 0xFE, 0x61, 0))).toBeNull(); // UTF-16
  });
});
