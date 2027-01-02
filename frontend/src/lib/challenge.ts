import type { ChallengeEntry, ChallengeSpec, ChallengeTest, Costs, TestValue } from '@/isa/challenge';
import type { TestResult } from './engine/types';
import { predictorName } from './timing';
import type { SimConfig } from './types';

// What the pages say about a challenge and about a check of it

/** A list of more words than this is shown by its beginning and its end. */
const MOST_WORDS = 12;

const plural = (n: number, what: string) => `${n.toLocaleString('en-GB')} ${what}${n === 1 ? '' : 's'}`;

/** A word of a test: a number, or an address as in "@numbers+8". */
function wordText(word: number | string): string {
  const [, block, by] = /^@([^+]+)(?:\+(\d+))?$/.exec(String(word)) ?? [];
  return block ? `address of ${block}${by ? ` + ${by}` : ''}` : String(word);
}

function listText(words: readonly (number | string)[]): string {
  const all = words.map(wordText);
  return all.length <= MOST_WORDS ? all.join(', ') : `${all.slice(0, 8).join(', ')}, … ${all.at(-1)} (${all.length} words)`;
}

function valueText(value: TestValue): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return `"${value}"`;
  if ('bytes' in value) return `bytes ${value.bytes.join(', ')}`;
  if ('space' in value) return `${plural(value.space, 'byte')}, whatever they hold`;
  return listText(value);
}

const named = (values: Readonly<Record<string, TestValue>> = {}) => Object.entries(values).map(([name, v]) => `${name}: ${valueText(v)}`);
const registers = (values: Readonly<Record<string, number | string>> = {}) => Object.entries(values).map(([name, v]) => `${name} = ${wordText(v)}`);

/** What a test sets before the program runs, and what it compares afterwards: a line for each value. */
export function testLines({ routine }: Pick<ChallengeSpec, 'routine'>, test: ChallengeTest): { given: string[]; typed: string[]; expected: string[]; printed: string | null } {
  return {
    given: [
      ...(routine ? [`${routine}(${(test.args ?? []).map(wordText).join(', ')})`] : []),
      ...registers(test.registers), ...named(test.data), ...named(test.labels),
    ],
    typed: [...test.input ?? []],
    expected: [
      ...(test.returns === undefined ? [] : [`returns ${wordText(test.returns)}`]),
      ...registers(test.registers_after), ...named(test.data_after), ...named(test.labels_after),
    ],
    printed: test.output ?? null,
  };
}

/** What the tests do with a program: who is used to whole programs types values in that are there before it starts. */
export function testsText({ routine, test: tests }: Pick<ChallengeSpec, 'routine' | 'test'>): string {
  const some = (keys: readonly (keyof ChallengeTest)[]) => tests.some((t) => keys.some((key) => Object.keys(t[key] ?? {}).length > 0));
  const values = 'the values under “Given”', sets = some(['registers', 'data', 'labels']), types = some(['input']) ? ' and types the lines under “Typed”' : '';
  return `${tests.length === 1 ? 'The' : 'Each'} test ${routine
    ? `calls \`${routine}\`${sets || some(['args']) ? ` with ${values}` : ''}`
    : `${sets ? `sets ${values}, then ` : ''}runs your program from its start`}${types}.`;
}

/** What a test cost. Cycles only if the challenge says on which machine they are counted: the learner's own can be another one. */
export const costText = (costs: Costs, timed: boolean) => plural(timed ? costs.cycles : costs.instructions, timed ? 'cycle' : 'instruction');

/** The number of the test whose costs stand for the program: that of the first goal, or else the first. */
export const measuredTest = ({ goal, test }: Pick<ChallengeSpec, 'goal' | 'test'>): number => Math.max(test.findIndex((t) => t.name === goal?.[0]?.test), 0);

/** The limits of the goals that are measured in a test, such as "at most 250 cycles". */
export const goalLines = ({ goal = [] }: Pick<ChallengeSpec, 'goal'>, test: ChallengeTest): string[] =>
  goal.filter((g) => g.test === test.name).flatMap((g) => (['instructions', 'cycles', 'stalls'] as const).flatMap((what) => (g[what] === undefined ? [] : [`at most ${plural(g[what], what.slice(0, -1))}`])));

/** The result of a test, in a word or two. */
export const RESULT: Record<TestResult['status'], string> = { passed: 'Passed', failed: 'Failed', 'goal-missed': 'Goal missed', 'not-built': 'Not run' };

/** What a check found, in a sentence or two. */
export function verdict({ test: tests }: Pick<ChallengeSpec, 'test'>, results: readonly TestResult[]): string {
  const at = results.findIndex((r) => r.status !== 'passed'), passed = results.filter((r) => r.status === 'passed').length;
  if (!results.length) return 'The check did not finish.';
  if (at < 0) return passed === tests.length ? `${tests.length === 1 ? 'The test' : `All ${tests.length} tests`} passed.` : 'The check did not finish.';
  if (results[at].status === 'not-built') return 'No test could run.';
  const what = results[at].status === 'failed' ? 'failed' : 'missed its goal';
  return `${passed} of ${plural(tests.length, 'test')} passed. “${tests[at].name}” ${what}.`;
}

export interface MessagePart { text: string; code?: boolean; line?: number }

/**
 * What a check says about a test, in parts: code, which has backquotes there, the lines of the program that it names, and
 * the rest. What the program printed or stored is in double quotes and can hold anything, so it stays as it is. A line of
 * the output is called that, and is none of the program.
 */
export function messageParts({ message, line }: Pick<TestResult, 'message' | 'line'>): MessagePart[] {
  const parts: MessagePart[] = [];
  let at = 0;
  for (const m of (message ?? '').matchAll(/"[^]*?"(?=[,.\s]|$)|`([^`]*)`|\blines? (\d+)\b(?: to \d+)?(?! of the output)/gi)) {
    const [all, code, first] = m;
    if (code === undefined && (first === undefined || line === null)) continue;
    if (m.index > at) parts.push({ text: message!.slice(at, m.index) });
    parts.push(code === undefined ? { text: all, line: Number(first) } : { text: code, code: true });
    at = m.index + all.length;
  }
  if (at < (message ?? '').length) parts.push({ text: message!.slice(at) });
  if (line !== null && !parts.some((p) => p.line)) parts.push({ text: ' ' }, { text: `See line ${line}`, line });
  return parts;
}

/** The machine that a challenge counts cycles on. What costs nothing extra is left out. */
export function machineText({ forwarding, predictor, branch_stage, ex_cycles, l1d, l1i }: SimConfig): string {
  return [
    `forwarding ${forwarding ? 'on' : 'off'}`, `branch predictor ${predictorName(predictor)}`, branch_stage && `branches resolved in ${branch_stage}`,
    ex_cycles && ex_cycles.multiply > 1 && `integer multiply in ${ex_cycles.multiply} cycles`, ex_cycles && ex_cycles.divide > 1 && `integer divide in ${ex_cycles.divide} cycles`,
    l1d.miss_penalty && `${plural(l1d.miss_penalty, 'cycle')} for each miss in the data cache of ${plural(l1d.size, 'byte')}`, l1i.miss_penalty && `${plural(l1i.miss_penalty, 'cycle')} for each miss in the instruction cache of ${plural(l1i.size, 'byte')}`,
  ].filter(Boolean).join(', ');
}

/** How far the learner is with a challenge; null if they have not begun. */
export function progressText({ spec, timing }: ChallengeEntry, solved: { version?: number; costs?: Costs } | undefined, started: boolean): string | null {
  if (!solved) return started ? 'Started' : null;
  if ((solved.version ?? spec.version) < spec.version) return 'Solved, before it changed';
  return solved.costs ? `Solved, ${costText(solved.costs, timing !== null)}` : 'Solved';
}
