import type { SimConfig } from '@/lib/types';
import type { Example } from './types';

/** The instructions after which a test is stopped, if the challenge does not say fewer. */
export const STOP_AFTER = 20_000;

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
  /** Instructions after which a test is stopped. */
  readonly stop_after?: number;
  readonly test: readonly {
    readonly name: string;
    /** Shows only its name until it fails. */
    readonly hidden?: boolean;
    readonly [key: string]: unknown;
  }[];
  readonly goal?: readonly { readonly name: string; readonly test: string; readonly instructions?: number; readonly cycles?: number; readonly stalls?: number }[];
  readonly solution: readonly {
    readonly file: string;
    readonly name: string;
    readonly about?: string;
    /** "never": the page shows what it costs and not its text. */
    readonly show?: 'never';
  }[];
  readonly [key: string]: unknown;
}

export interface Costs { readonly instructions: number; readonly cycles: number; readonly stalls: number }

/** A challenge with what its files say. */
export interface ChallengeEntry {
  readonly spec: ChallengeSpec;
  /** The machine that its goals are measured on, or null if it does not set one. */
  readonly timing: SimConfig | null;
  /** What the learner begins with. */
  readonly starter: string;
  /** What each solution costs, measured in the test of the first goal, or else in the first test. */
  readonly costs: readonly Costs[];
}

/** Challenges that are listed together, by their ids and in that order. */
export interface ChallengeSet { readonly id: string; readonly title: string; readonly challenges: readonly string[] }
