import { describe, expect, it } from 'vitest';
import { challengeAddress, challengeInLink, challengeOf, isaOf } from '@/isa';
import type { ChallengeTest } from '@/isa/challenge';
import { costText, goalLines, machineText, messageParts, progressText, testLines, testsText, verdict } from '@/lib/challenge';
import type { TestResult } from '@/lib/engine/types';
import type { SimConfig } from '@/lib/types';

const costs = { instructions: 1, cycles: 1234, stalls: 0 };
const test = (more: Partial<ChallengeTest> = {}): ChallengeTest => ({ name: 'a test', ...more });
const lines = (more: Partial<ChallengeTest>, routine?: string) => testLines({ routine }, test(more));

describe('what a test sets and compares', () => {
  it('is a line for each value, in the order in which it is set', () => {
    expect(lines({
      args: ['@numbers', 3], registers: { '$t0': -1 }, data: { numbers: [1, '@text+8', 3] }, labels: { text: 'hi' }, input: ['5', ''],
      returns: 4, registers_after: { '$s0': '@numbers' }, data_after: { numbers: { bytes: [1, 255] } }, labels_after: { count: 7 }, output: 'done\n',
    }, 'sum')).toEqual({
      given: ['sum(address of numbers, 3)', '$t0 = -1', 'numbers: 1, address of text + 8, 3', 'text: "hi"'],
      typed: ['5', ''],
      expected: ['returns 4', '$s0 = address of numbers', 'numbers: bytes 1, 255', 'count: 7'],
      printed: 'done\n',
    });
    expect(lines({})).toEqual({ given: [], typed: [], expected: [], printed: null });
    expect(lines({}, 'main').given).toEqual(['main()']);
  });

  it('keeps a result of 0 and an empty output', () => {
    expect(lines({ returns: 0, output: '' })).toMatchObject({ expected: ['returns 0'], printed: '' });
  });

  it('shortens a long list, but says its last word and its length', () => {
    const words = (n: number) => lines({ data: { a: Array.from({ length: n }, (_, i) => i + 1) } }).given[0];
    expect(words(12)).toBe('a: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12');
    expect(words(13)).toBe('a: 1, 2, 3, 4, 5, 6, 7, 8, … 13 (13 words)');
  });

  it('does not say what nobody may rely on', () => {
    expect(lines({ data: { room: { space: 8 }, one: { space: 1 } } }).given).toEqual(['room: 8 bytes, whatever they hold', 'one: 1 byte, whatever they hold']);
  });

  it('can be said for every test of every challenge', () => {
    for (const { spec } of isaOf().challenges) for (const t of spec.test) {
      const { given, typed, expected, printed } = testLines(spec, t), all = [...given, ...typed, ...expected, ...goalLines(spec, t)];
      expect(all.join('\n'), `${spec.id}, ${t.name}`).not.toMatch(/undefined|NaN|\[object|@/);
      expect(expected.length > 0 || printed !== null, `${spec.id}, ${t.name}`).toBe(true);
    }
  });
});

describe('what the tests do with a program', () => {
  const said = (routine: string | undefined, ...tests: Partial<ChallengeTest>[]) => testsText({ routine, test: tests.map(test) });

  it('is said from what they set', () => {
    expect(said(undefined, { registers: { '$t0': 5 } }, { output: 'x' })).toBe('Each test sets the values under “Given”, then runs your program from its start.');
    expect(said(undefined, { data: { a: [1] } })).toBe('The test sets the values under “Given”, then runs your program from its start.');
    expect(said(undefined, { input: ['5'] }, {})).toBe('Each test runs your program from its start and types the lines under “Typed”.');
    expect(said(undefined, { labels: { n: 1 }, input: ['5'] })).toBe('The test sets the values under “Given”, then runs your program from its start and types the lines under “Typed”.');
    expect(said(undefined, { output: 'x', input: [], registers: {} })).toBe('The test runs your program from its start.');
    expect(said('sum', { args: [1, 2] }, { args: [3, 4] })).toBe('Each test calls `sum` with the values under “Given”.');
    expect(said('main', { args: [], input: ['5'] })).toBe('The test calls `main` and types the lines under “Typed”.');
  });
});

describe('goals and costs', () => {
  it('are of the test they name', () => {
    const goal = [{ name: 'short', test: 'a test', cycles: 1, instructions: 2000 }, { name: 'quick', test: 'another', stalls: 3 }];
    expect(goalLines({ goal }, test())).toEqual(['at most 2,000 instructions', 'at most 1 cycle']);
    expect(goalLines({}, test())).toEqual([]);
  });

  it('are in cycles only if the challenge names the machine', () => {
    expect(costText(costs, true)).toBe('1,234 cycles');
    expect(costText(costs, false)).toBe('1 instruction');
  });
});

describe('what a check found', () => {
  const said = (tests: number, ...statuses: TestResult['status'][]) => verdict({ test: Array.from({ length: tests }, (_, i) => test({ name: `test ${i + 1}` })) },
    statuses.map((status) => ({ status, message: null, line: null, expected: null, actual: null, costs: null, goals: [] })));

  it.each([
    [1, ['passed'], 'The test passed.'],
    [2, ['passed', 'passed'], 'All 2 tests passed.'],
    [3, ['passed', 'failed', 'passed'], '2 of 3 tests passed. “test 2” failed.'],
    [2, ['goal-missed', 'failed'], '0 of 2 tests passed. “test 1” missed its goal.'],
    [1, ['failed'], '0 of 1 test passed. “test 1” failed.'],
    [2, ['not-built'], 'No test could run.'],
    [2, ['passed'], 'The check did not finish.'],
    [2, [], 'The check did not finish.'],
  ] as const)('of %i tests: %j', (tests, statuses, text) => { expect(said(tests, ...statuses)).toBe(text); });
});

describe('the sentence about a test', () => {
  /** Code as <code>, and what leads to a line with its number. */
  const marked = (message: string | null, line: number | null = null) =>
    messageParts({ message, line }).map((p) => (p.code ? `<${p.text}>` : p.line ? `[${p.text}|${p.line}]` : p.text)).join('');

  it('leads to the lines that it names', () => {
    expect(marked('Line 4 reads memory behind the end of `numbers`.', 4)).toBe('[Line 4|4] reads memory behind the end of <numbers>.');
    expect(marked('325 cycles, at most 250. Most were lost on line 9 (79) and line 6 (40).', 9)).toBe('325 cycles, at most 250. Most were lost on [line 9|9] (79) and [line 6|6] (40).');
    expect(marked('Still running after 20,000 instructions, going round lines 4 to 9.', 4)).toBe('Still running after 20,000 instructions, going round [lines 4 to 9|4].');
  });

  it('leads to no line of the output', () => {
    expect(marked('Line 1 of the output is "-7", expected "12". Line 12 prints `$a0`, which was never set.', 12)).toBe('Line 1 of the output is "-7", expected "12". [Line 12|12] prints <$a0>, which was never set.');
    expect(marked('Line 12 of the output is missing: it should be "b". The test puts a value in `$a0` before the program starts. Lines 3 and 5 replace it.', 3)).toBe('Line 12 of the output is missing: it should be "b". The test puts a value in <$a0> before the program starts. [Lines 3|3] and 5 replace it.');
  });

  it('leads to the line that it is about if it names none', () => {
    expect(marked('`$s0` is 99, expected 0.', 7)).toBe('<$s0> is 99, expected 0. [See line 7|7]');
    expect(marked('`$s0` is 99, expected 0.')).toBe('<$s0> is 99, expected 0.');
    expect(marked(null)).toBe('');
  });

  it('leaves what the program printed or stored as it is', () => {
    expect(marked('Line 1 of the output is "`12", expected "12".')).toBe('Line 1 of the output is "`12", expected "12".');
    expect(marked('Line 2 of the output is "a "`b` line 3", expected "c".')).toBe('Line 2 of the output is "a "`b` line 3", expected "c".');
    expect(marked('`text` is "line 5\n`", expected "x".', 8)).toBe('<text> is "line 5\n`", expected "x". [See line 8|8]');
  });
});

describe('the machine of a challenge', () => {
  it('is said without what costs nothing', () => {
    const { timing } = challengeOf('mips32/no-stalls')!;
    expect(machineText(timing!)).toBe('forwarding on, branch predictor always not taken, branches resolved in ID');
    const slow: SimConfig = { ...timing!, forwarding: false, ex_cycles: { multiply: 4, divide: 1 }, l1d: { ...timing!.l1d, miss_penalty: 10 }, l1i: { ...timing!.l1i, miss_penalty: 1 } };
    expect(machineText(slow)).toBe('forwarding off, branch predictor always not taken, branches resolved in ID, integer multiply in 4 cycles, 10 cycles for each miss in the data cache of 4,096 bytes, 1 cycle for each miss in the instruction cache of 4,096 bytes');
  });
});

describe('how far the learner is', () => {
  it('is said from what the browser keeps', () => {
    const [plain, timed] = ['mips32/sum-array', 'mips32/no-stalls'].map((n) => challengeOf(n)!), { version } = plain.spec;
    expect(progressText(plain, undefined, false)).toBeNull();
    expect(progressText(plain, undefined, true)).toBe('Started');
    expect(progressText(plain, { version, costs }, true)).toBe('Solved, 1 instruction');
    expect(progressText(timed, { costs }, false)).toBe('Solved, 1,234 cycles');
    expect(progressText(plain, {}, false)).toBe('Solved');
    expect(progressText({ ...plain, spec: { ...plain.spec, version: version + 1 } }, { version, costs }, false)).toBe('Solved, before it changed');
  });
});

describe('the link to a challenge', () => {
  it('needs no instruction set for the usual one, and says any other', () => {
    for (const { spec } of isaOf().challenges) {
      const name = `${spec.isa}/${spec.id}`, address = challengeAddress(name);
      expect(address).toBe(`/?challenge=${spec.id}`);
      expect(challengeInLink(new URL(address, 'http://app').searchParams.get('challenge')!)).toBe(name);
      expect(challengeInLink(name)).toBe(name);
    }
    expect(challengeAddress('rv32i/sum')).toBe('/?challenge=rv32i/sum');
    expect(challengeInLink('rv32i/sum')).toBe('rv32i/sum');
  });
});
