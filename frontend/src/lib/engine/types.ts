import type { ChallengeSpec, Costs } from '../../isa/challenge';
import type { AssembleResult, ConfigPatch, PipelineState, SimConfig, SimState } from '../types';

/**
 * What the UI asks of a simulator, wherever it runs. Every implementation keeps these rules, so its
 * callers need to know nothing about how requests travel:
 *
 * 1. Requests are answered in the order they were made.
 * 2. After load, loadTest, reset or pause resolves, no state of an earlier run arrives.
 * 3. onState delivers exactly one state that is not "running" for each run, unless one of those
 *    calls ended the run.
 * 4. Requests made while the engine is starting, or before start(), wait for it.
 * 5. A request the engine refuses rejects with an EngineError. A reply that carries a state resolves,
 *    even if that state is an error.
 * 6. On failure, restart() or dispose(), every request without an answer rejects.
 */
export interface Engine {
  readonly kind: 'http' | 'browser';
  start(on: EngineEvents): void;
  /** Gives up on every request without an answer and begins again. */
  restart(): void;
  dispose(): void;

  assemble(source: string): Promise<AssembleResult>;
  disassemble(words: string[]): Promise<DisassembleResult>;
  /** seed is where random numbers start that the program draws without a seed of its own. Without one they differ in every run. */
  load(program: AssembleResult, seed?: number | null): Promise<SimState>;
  /** Executes up to count instructions (at most 5,000): fewer if the program needs input, ends or fails. Breakpoints do not stop it. */
  step(count?: number): Promise<SimState>;
  stepBack(): Promise<SimState>;
  /** Resolves once the run has started; its states arrive through onState. */
  run(): Promise<void>;
  /** Resolves with the state the program stopped in. */
  pause(): Promise<SimState>;
  reset(): Promise<SimState>;
  state(): Promise<SimState>;
  input(line: string): Promise<SimState>;
  setBreakpoints(addresses: number[]): Promise<void>;
  /**
   * The `pipeline` of the state in another cycle of its diagram: from the first row's `if` to the last `wb`. Any other
   * cycle is refused, and so is every one during a run.
   */
  pipeline(cycle: number): Promise<PipelineState>;
  memory(addr: number, words: number): Promise<MemoryWindow>;
  setConfig(config: ConfigPatch): Promise<SimState & { message?: string }>;
  /** What the text of a challenge.toml says. Refused if it breaks a rule of the format, with words for its author. */
  readChallenge(text: string): Promise<ChallengeFile>;
  /**
   * What one test of a challenge (its number, from 0) says about a program. It runs on a machine of its own, with the
   * settings of the challenge, so nothing that the other calls give changes.
   */
  check(source: string, challenge: ChallengeSpec, test: number): Promise<TestResult>;
  /**
   * Loads a program as a test begins it, to step through or to run. The lines of input that the test has are typed when
   * the program asks. The settings of the timing stay as they are. Refused if the program cannot run the test.
   */
  loadTest(source: string, challenge: ChallengeSpec, test: number): Promise<SimState>;
}

/** A challenge as somebody wrote it in a file, and the whole configuration that its cycles are counted on, if it says one. */
export interface ChallengeFile { challenge: ChallengeSpec & { readonly starter?: string }; timing: SimConfig | null }

export interface EngineEvents {
  /** A state reported during a run. */
  onState(state: SimState): void;
  onStatus(status: EngineStatus): void;
}

export type EngineStatus =
  /** loaded and total are bytes, when there is something to download. */
  | { phase: 'starting'; loaded?: number; total?: number }
  /** Sent at the start and after every interruption. fresh: the engine holds no program. */
  | { phase: 'ready'; fresh: boolean }
  /** No answer for a while. Clears itself if one comes. */
  | { phase: 'slow'; message: string }
  /** The server cannot be reached or does not work. The engine keeps trying. */
  | { phase: 'offline'; message: string }
  /** The engine stopped working and needs restart(). */
  | { phase: 'failed'; message: string };

export interface TestResult {
  /** not-built: no test can run, because of errors or a label that is missing. */
  status: 'passed' | 'failed' | 'goal-missed' | 'not-built';
  /** A sentence or two for the learner, with code in backquotes; null if the test passed. */
  message: string | null;
  /** The line of the program that it is about. */
  line: number | null;
  /** The two values or texts, where two are compared. */
  expected: string | null;
  actual: string | null;
  /** Null if nothing ran. */
  costs: Costs | null;
  /** Empty if the test did not get as far. */
  goals: { name: string; what: keyof Costs; have: number; limit: number; met: boolean }[];
}

export interface DisassembleResult { assembly_code: string; errors: { message: string; line?: number }[] }
export interface MemoryWindow { base: number; words: number[] }

/**
 * Why a request has no result: the engine refused it, could not be reached, or was stopped before
 * it answered.
 */
export class EngineError extends Error {
  /** Of a stopped request: the engine was working on it, so to ask again may stop the engine again. */
  begun = false;

  constructor(public kind: 'refused' | 'unreachable' | 'stopped', message: string, public status?: number, public body?: unknown) { super(message); }
}
