import type { SimConfig } from '@/lib/types';
import type { Example } from './types';

/** The instructions after which a test is stopped, if the challenge does not say fewer. */
export const STOP_AFTER = 20_000;

/** What a test puts in memory or finds there: words, of which some are addresses as in "@numbers+8", a text, one word, or bytes. */
export type TestValue = readonly (number | string)[] | string | number | { readonly bytes: readonly number[] } | { readonly space: number };

export interface ChallengeTest {
  readonly name: string;
  /** Shows only its name until it fails. */
  readonly hidden?: boolean;
  // Before the test
  readonly data?: Readonly<Record<string, TestValue>>;
  readonly labels?: Readonly<Record<string, TestValue>>;
  readonly registers?: Readonly<Record<string, number | string>>;
  readonly args?: readonly (number | string)[];
  readonly input?: readonly string[];
  // After it
  readonly returns?: number | string;
  readonly registers_after?: Readonly<Record<string, number | string>>;
  readonly data_after?: Readonly<Record<string, TestValue>>;
  readonly labels_after?: Readonly<Record<string, TestValue>>;
  readonly output?: string;
  readonly [key: string]: unknown;
}

/**
 * A challenge as its author wrote it, which is also what the simulator gets for a check. docs/spec/challenge-v1.md describes
 * every key; here are those that the pages read.
 */
export interface ChallengeSpec {
  readonly format: 1;
  /** In links and in saved work, so it never changes. */
  readonly id: string;
  /** Raised when the task, a test or a goal changes. */
  readonly version: number;
  readonly isa: string;
  readonly title: string;
  readonly topic: Example['topic'];
  readonly level: Example['level'];
  /** The one idea, shown after solving. */
  readonly teaches: string;
  /** Paragraphs, lines that start with "- ", and code in backquotes. */
  readonly brief: string;
  readonly hints?: readonly string[];
  /** The id of a guide on Learn. */
  readonly guide?: string;
  /** The label that every test calls. */
  readonly routine?: string;
  /** Instructions after which a test is stopped. */
  readonly stop_after?: number;
  readonly test: readonly ChallengeTest[];
  readonly goal?: readonly { readonly name: string; readonly test: string; readonly instructions?: number; readonly cycles?: number; readonly stalls?: number }[];
  /** Every challenge of this page has one; one that somebody opened from a file has none. */
  readonly solution?: readonly {
    readonly file: string;
    readonly name: string;
    readonly about?: string;
    /** "never": the page shows what it costs and not its text. */
    readonly show?: 'never';
  }[];
  readonly [key: string]: unknown;
}

export interface Costs { readonly instructions: number; readonly cycles: number; readonly stalls: number }

/** The name of a challenge in links and in saved work, as in "mips32/sum-array". */
export const nameOf = ({ isa, id }: Pick<ChallengeSpec, 'isa' | 'id'>): string => `${isa}/${id}`;

/** A challenge with what its files say. */
export interface ChallengeEntry {
  readonly spec: ChallengeSpec;
  /** The machine that its goals are measured on, or null if it does not set one. */
  readonly timing: SimConfig | null;
  /** What the learner begins with. */
  readonly starter: string;
  /** What each solution costs, measured in the test of the first goal, or else in the first test. */
  readonly costs: readonly Costs[];
  /** The text of each solution, or null where the page may show only what it costs. Shown after solving. */
  readonly solutions: readonly (string | null)[];
}

/** Challenges that are listed together, by their ids and in that order. */
export interface ChallengeSet { readonly id: string; readonly title: string; readonly challenges: readonly string[] }
