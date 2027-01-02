import { challengeOf, isaOf } from '@/isa';
import { nameOf, type ChallengeEntry } from '@/isa/challenge';
import { costText, measuredTest } from './challenge';
import type { TestResult } from './engine/types';
import { withLf } from './format';

// Programs as files: what a file says about its challenge, in comments behind the last line, so that line numbers stay right.
// docs/spec/challenge-v1.md describes it under "Saved programs", and tools/challenges.py reads it too.

const MARK = /^\s*(\S+)\s+--- Opcodile result \d+\s*$/;
const FOR = /^challenge: *([a-z0-9]+\/[a-z0-9]+(?:-[a-z0-9]+)*), *version \d+/;
/** The lines as the page writes them, with nothing behind them. */
const WRITTEN = [new RegExp(`${FOR.source}$`), /^checked: *\d+ of \d+ tests? passed(; [\d,]+ (instructions?|cycles?))?$/];

/** In bytes. No program that somebody wrote is that long. */
export const LARGEST_FILE = 1_000_000;

/** A program with what a check said about it. */
export function withResult(source: string, { spec, timing }: ChallengeEntry, results: readonly TestResult[]): string {
  const { comment } = isaOf(spec.isa).language, { costs } = results[measuredTest(spec)] ?? {};
  const passed = results.filter((r) => r.status === 'passed').length, tests = spec.test.length;
  return [
    source.replace(/\n$/, ''),
    `${comment} --- Opcodile result 1`,
    `${comment} challenge: ${nameOf(spec)}, version ${spec.version}`,
    `${comment} checked: ${passed} of ${tests} ${tests === 1 ? 'test' : 'tests'} passed${costs ? `; ${costText(costs, timing !== null)}` : ''}`,
    '',
  ].join('\n');
}

/**
 * The program in a file without the lines that the page wrote behind it, and the name of its challenge. Every other line
 * stays, also a comment between them or a note on one of them: somebody has written it. So do all of them if this page does
 * not have the challenge, which `known` says.
 */
export function withoutResult(text: string, known: (challenge: string) => boolean = (name) => challengeOf(name) !== null): { source: string; challenge: string | null } {
  const source = withLf(text), lines = source.split('\n'), mark = lines.findLastIndex((l) => MARK.test(l));
  if (mark < 0) return { source, challenge: null };
  const sign = MARK.exec(lines[mark])![1], others = lines.findIndex((l, i) => i > mark && !l.trimStart().startsWith(sign));
  const said = lines.slice(mark + 1, others < 0 ? undefined : others).map((l) => l.trimStart().slice(sign.length).trim());
  const challenge = said.map((l) => FOR.exec(l)?.[1]).find(Boolean) ?? null;
  if (challenge === null || !known(challenge)) return { source, challenge };
  const ours = [mark, ...WRITTEN.map((what) => said.findIndex((l) => what.test(l))).filter((at) => at >= 0).map((at) => mark + 1 + at)];
  return { source: lines.filter((_, i) => !ours.includes(i)).join('\n'), challenge };
}

/** The text in a file, or null if it is not UTF-8. */
export function utf8In(bytes: ArrayBuffer): string | null {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; }
}

/** The program in a file, or null if it holds something else. Older editors on Windows do not write UTF-8. */
export function textIn(bytes: ArrayBuffer): string | null {
  const text = utf8In(bytes) ?? new TextDecoder('windows-1252').decode(bytes);
  return text.includes('\0') ? null : text;
}
