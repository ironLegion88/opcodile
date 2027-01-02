'use client';

import { create } from 'zustand';
import { isProgramKey, openDocuments, visible, type Doc, type DocId, type Documents, type Kept, type Removed, type Solved } from './documents';
import { createEngine, EngineError, type EngineStatus, type TestResult } from './engine';
import { challengeInLink, challengeOf, isaOf } from '@/isa';
import { nameOf, STOP_AFTER, type ChallengeEntry } from '@/isa/challenge';
import { measuredTest } from './challenge';
import { LARGEST_FILE, textIn, utf8In, withoutResult } from './saved-file';
import type { AsmProblem, AssembleResult, ConfigPatch, SimConfig, SimState } from './types';

/** The inspector's tabs for what every machine has. The instruction set adds its own: IsaModule.panels. */
export const TABS = [
  { id: 'registers', label: 'Registers' },
  { id: 'stack', label: 'Stack' },
  { id: 'memory', label: 'Data' },
  { id: 'console', label: 'Console' },
] as const;
export type Theme = 'light' | 'dark';
/** The choices for how many instructions a second autoStep() executes. */
export const SPEEDS = [0.5, 1, 2, 5, 10, 20] as const;

/**
 * A program in the list of all. `changed` is when it was last changed, or 0 for an example or an empty program as it came.
 * `label` is its name, with what tells it apart if it is such a one and a program of the learner's has the same name.
 */
export interface Listed {
  id: DocId; name: string; label: string; unsaved: boolean; changed: number;
  /** The challenge that it is for, by the name that `challengeIn` takes. */
  challenge: string | null;
}

/** A deleted program: whether it was in the editor, and the one that was deleted before it and can be brought back after it. */
export interface Deleted extends Removed { front: boolean; before: Deleted | null; startedAgain?: boolean }

/** What became of a program that undoDelete() can bring back. */
export const deletedText = ({ doc, startedAgain }: Deleted) => (startedAgain ? `${doc.name} is back at its start.` : `${doc.name} was deleted.`);

/** What the tests of a challenge say about a program. */
export interface Checked {
  /** Tells this check from any other one. */
  run: number;
  /** The text that was checked, which may have been edited since. */
  source: string;
  /** In the order of the tests. Fewer than there are if it goes on, or if it ended before the last one. */
  results: TestResult[];
  running: boolean;
}

/** What the assembler made of a program, its seed, and what is chosen and known of its challenge: kept while another one is in the editor, and not stored. */
interface Work {
  /** The last result without errors, and the text that it is of. */
  assembled: AssembleResult | null;
  assembledFor: string | null;
  problems: AsmProblem[];
  /** The last text with an answer from the assembler, whether or not it had errors. */
  answeredFor: string | null;
  /** What random numbers start from in every run; null for others each time. Not stored: it has the life of a run. */
  seed: number | null;
  /** The number of the test, from 0, that a run of a challenge starts from. */
  test: number;
  checked: Checked | null;
  /** How many hints of the challenge are shown. */
  hints: number;
  /** Whether the section of the challenge shows only its title. */
  folded: boolean;
}
/** What tells a program as it came from one of the learner's with the same name. */
const AS_IT_CAME: Partial<Record<string, string>> = { example: ' · original', new: ' · empty', challenge: ' · start' };
const NO_WORK: Work = { assembled: null, assembledFor: null, problems: [], answeredFor: null, seed: null, test: 0, checked: null, hints: 0, folded: false };

/** What the machine was loaded with: whose program, its name and text, what the assembler made of it, and its seed. */
export interface Loaded {
  doc: DocId; name: string; source: string; result: AssembleResult; seed: number | null;
  /** The challenge, by the name that `challengeIn` takes, and its test that the program is at; null if it is for none. */
  challenge: { id: string; test: number } | null;
}

interface Store {
  /** The program in the editor. Two programs are two also if their texts are the same; an edit changes the id only after a conflict. */
  doc: DocId;
  fileName: string;
  source: string;
  /** Whether it is the learner's: not an example or an empty program as it came. */
  own: boolean;
  /** The programs that are open, and the other ones that the browser keeps. */
  open: Listed[];
  others: Listed[];
  /** The programs whose last change the browser did not take. */
  unsaved: ReturnType<Documents['unsaved']>;
  /** The program that was deleted last, until it is brought back or let go. */
  deleted: Deleted | null;
  /** The challenge that the program in the editor is for, by the name that `challengeIn` takes; null if it is for none. */
  challenge: string | null;
  /** The number of the test that Run, Step and Reset start from, if it is for one. */
  test: number;
  /** What the last check of the program in the editor said. */
  checked: Checked | null;
  /** How many hints are shown, and whether the section shows only the title. Nobody stores either. */
  hints: number;
  folded: boolean;
  /** The solved challenges by their names. */
  solved: Record<string, Solved>;
  /** The challenges that the learner has opened from files, which the browser keeps. */
  fromFiles: ChallengeEntry[];

  assembled: AssembleResult | null;
  assembledFor: string | null;
  problems: AsmProblem[];
  /** The line that the cursor is to go to, until the editor has seen to it. */
  lineAsked: number | null;
  /** The program in the machine. It stays after an edit or when another one is opened, so that the last run keeps its lines. */
  loaded: Loaded | null;

  sim: SimState | null;
  prev: SimState | null;
  changeTick: number;
  /** The id of the simulator's instruction set; `useIsa` gives all there is to know about it. */
  isa: string;

  breakpoints: number[];
  /** The seed that every run of this program gets for its random numbers; null for another one in each run. */
  seed: number | null;
  engineStatus: EngineStatus;
  busy: boolean;
  /** The program steps by itself, see autoStep(). Between two steps, and while it waits for input, the machine is not "running". */
  stepping: boolean;
  /** Steps a second, one of `SPEEDS`. */
  speed: number;
  /** A change of configuration is taking long: the whole run so far is timed again. */
  applying: boolean;
  /** `offline` marks the "can't reach the simulator" notice, which goes when the simulator is ready again. */
  notice: { kind: 'error' | 'info'; text: string; offline?: boolean; link?: { href: string; text: string } } | null;
  consoleUnread: boolean;

  theme: Theme;
  /** The id of the inspector's tab: one of `TABS`, or of a panel of the instruction set. */
  inspector: string;

  init: () => void;
  /** `breakpoints` are the lines they are on now, if the edit may have moved them. */
  setSource: (text: string, breakpoints?: number[]) => void;
  /** Brings a program to the front, as it was left. */
  show: (id: DocId) => void;
  openExample: (id: string) => void;
  newFile: () => void;
  /**
   * Opens a program from the computer beside the other ones, and says whether it did. One that was saved with a result is
   * the draft for its challenge. A file whose name ends with .toml is a challenge, which the browser keeps from now on.
   */
  openFile: (file: File) => Promise<boolean>;
  /** Forgets a challenge from a file. The learner's program for it stays, and so does that it is solved, if the file is opened again. */
  removeChallenge: (name: string) => void;
  /** Opens the learner's draft for a challenge beside the other programs, or what it starts with. False if there is no such challenge. */
  openChallenge: (id: string) => boolean;
  /** Chooses the test that Run, Step and Reset start from. */
  setTest: (test: number) => void;
  /** Checks the program in the editor against the tests of its challenge, one after the other. The machine and its run stay as they are. */
  check: () => Promise<void>;
  /** Puts the machine at the start of a test, from which Run, Step and Reset start from now on. */
  stepThrough: (test: number) => Promise<void>;
  /** Puts the challenge in the editor back to what it began with; undoDelete() brings the learner's text back. */
  startAgain: () => void;
  showHint: () => void;
  setFolded: (folded: boolean) => void;
  /** Has the editor put the cursor on a line. It takes the request back when it has done so. */
  goToLine: (line: number) => void;
  /** Opens a copy of the program in the editor, which the browser keeps. */
  duplicate: () => void;
  /** Gives a program another name, and says why if it cannot have that one. */
  rename: (id: DocId, name: string) => 'empty' | 'taken' | null;
  /** Closes a program, or the one in the editor. The browser keeps it if it is the learner's own. */
  close: (id?: DocId) => void;
  /** Deletes a program from the browser, or the one in the editor; undoDelete() brings it back. */
  remove: (id?: DocId) => void;
  /** Brings back the program that was deleted last; again, the one before it. */
  undoDelete: () => void;
  /** Lets all deleted programs go. */
  forgetDeleted: () => void;
  /** Deletes all programs from the browser, which challenges are solved, and what the machine has of a program. Settings stay. */
  removeAll: () => Promise<void>;
  /** Reads the list of programs again, to which other browser tabs can have added some. */
  refresh: () => void;
  assemble: () => Promise<AssembleResult | null>;
  /** Has the program of the editor in the machine. False if it has errors, could not be loaded, or was changed meanwhile. */
  ensureLoaded: () => Promise<boolean>;
  step: () => Promise<void>;
  stepBack: () => Promise<void>;
  /**
   * Goes on stepping, `speed` times a second, until a breakpoint, the end, an error, pause(), or another program. It waits
   * for input together with the program. Each step shows what step() shows.
   */
  autoStep: () => Promise<void>;
  setSpeed: (speed: number) => void;
  run: () => Promise<void>;
  pause: () => Promise<void>;
  reset: () => Promise<void>;
  provideInput: (value: string) => Promise<void>;
  toggleBreakpoint: (line: number) => void;
  /** Changes the learner's settings of the pipeline and the caches, unless the machine is at a challenge that has its own. */
  setConfig: (c: ConfigPatch) => Promise<void>;
  restartEngine: () => void;
  setTheme: (t: Theme) => void;
  setInspector: (t: string) => void;
  /** Whether every run of this program gets the same random numbers, and which. */
  setSeed: (seed: number | null) => void;
  dismissNotice: () => void;
  openLink: (p: URLSearchParams) => Promise<void>;
}

const THEME_KEY = 'mips-studio.theme';
const CONFIG_KEY = 'mips-studio.config.v1';
const SPEED_KEY = 'mips-studio.speed.v1';
/** Whether the learner has been told once that a closed program is not gone. */
const CLOSED_KEY = 'opcodile.closed-once.v1';
const safeGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const safeSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

/** Opened by init(), since a page that is made in advance has no browser to ask. */
let docs: Documents;
const works = new Map<DocId, Work>();
/** The text of any program. */
export const sourceOf = (id: DocId): string => docs.get(id)?.source ?? '';
/** The ids that programs had before a conflict with another browser tab gave them one of their own. */
const former = new Map<DocId, DocId>();
/** The former id of a program, told once: to whoever keeps something under it. */
export const takeFormerId = (id: DocId): DocId | undefined => { const was = former.get(id); former.delete(id); return was; };

/** What a link can name, and where all of its kind are listed. */
const LISTS = { example: { page: 'Learn', href: '/learn#examples' }, challenge: { page: 'Practice', href: '/practice' } } as const;
/** An id from an address can have any length. */
const MOST_OF_AN_ID = 60;

/** The simulator behind the store. Pages use it directly for what leaves the machine alone: assembling other text, reading memory. */
export const engine = createEngine();

/** Goes up when autoStep() begins and when something stops it, so that each call knows whether it is still wanted. */
let walks = 0;
/** Goes up with each check of a challenge. */
let checks = 0;
/** Goes up when another program comes to the editor. */
let visits = 0;
/** The automatic step that the machine is at, or the last one. It never rejects. */
let atStep: Promise<void> = Promise.resolve();
let assembleTimer: ReturnType<typeof setTimeout> | null = null;
/** The assembly in progress, shared by everyone who asks for one meanwhile. */
let assembling: Promise<AssembleResult | null> | null = null;
let answeredFor: Work['answeredFor'] = null;
/** Texts that were being assembled when the engine was stopped: a new engine is not given them until the user asks. */
const stuckOn = new Set<string>();
export const isStuckOn = (source: string) => stuckOn.has(source);
export const setStuckOn = (source: string) => { stuckOn.add(source); };
/** A deep link that the engine stopped in the middle of, and the program that it had opened. */
let lostLink: { link: URLSearchParams; doc: DocId; source: string } | null = null;
/** Whether the learner has gone on from the link that this page was opened with. */
let linkLeft = false;
/** The program that the simulator was last asked to load, until it has answered. */
let loading: DocId | null = null;
const unreachable = (e: unknown) => e instanceof EngineError && e.kind === 'unreachable';

/** The settings that the learner has chosen, or the simulator's own, all of them; null until the simulator has said them. */
let ownConfig: SimConfig | null = null;
/**
 * The settings of a challenge that the simulator was given; null if it has the learner's, and undefined if nobody knows. It
 * changes when they are sent and not when the answer comes, so it says what holds for the next request.
 */
let givenConfig: SimConfig | null | undefined;

/** A challenge by its name, as in "mips32/sum-array": one from a file, or one of this site. Null if there is none. */
export const challengeIn = ({ fromFiles }: Pick<Store, 'fromFiles'>, name: string): ChallengeEntry | null =>
  fromFiles.find(({ spec }) => nameOf(spec) === name) ?? challengeOf(name);

/** The challenge in the machine if it has settings of its own; null if it leaves the learner's. */
const timedIn = (s: Pick<Store, 'loaded' | 'fromFiles'>): ChallengeEntry | null => {
  const entry = s.loaded?.challenge ? challengeIn(s, s.loaded.challenge.id) : null;
  return entry?.timing ? entry : null;
};

/** The title of the challenge in the machine if it has settings of its own: then nobody can change them. */
export const settingsFrom = (s: Pick<Store, 'loaded' | 'fromFiles'>): string | null => timedIn(s)?.spec.title ?? null;

/**
 * Whether the machine holds the program in the editor, at the chosen test if it is for a challenge. After an edit it does
 * not, until the program is loaded again.
 */
export const isLive = (s: Pick<Store, 'sim' | 'loaded' | 'source' | 'doc' | 'test'>): boolean =>
  !!s.sim && s.sim.state !== 'idle' && !!s.loaded && s.loaded.source === s.source && s.loaded.doc === s.doc && (s.loaded.challenge?.test ?? s.test) === s.test;

/** Whether the machine is not at the program in the editor but at another one. An edited program is still the same. */
const isAway = (s: Pick<Store, 'sim' | 'loaded' | 'doc'>): boolean => !!s.sim && s.sim.state !== 'idle' && !!s.loaded && s.loaded.doc !== s.doc;

/** Where a run has come to, as the end of a sentence about its program; null if it has not begun. */
const whereabouts = ({ state, steps }: SimState): string | null => ({
  running: 'still running', paused: `paused at step ${steps ?? 0}`, input_wait: `waiting for input at step ${steps ?? 0}`,
  finished: 'which has finished', error: 'which stopped with an error',
} as Partial<Record<SimState['state'], string>>)[state] ?? null;

/** Whether a run has begun and could still go on. */
const isUnderWay = ({ state }: SimState) => state === 'running' || state === 'paused' || state === 'input_wait';

/**
 * What to say beside the numbers of a run while another program is in the editor; null if they are of this one. A program
 * that is only loaded has no numbers yet, but it has `data` in memory.
 */
export const otherRun = (s: Pick<Store, 'sim' | 'loaded' | 'doc'>, data = false): string | null => {
  const where = isAway(s) ? whereabouts(s.sim!) ?? (data ? 'which has not run yet' : null) : null;
  return where && `The machine still holds ${s.loaded!.name}, ${where}.`;
};

/** Where the run of a program has come to, if the machine holds it and it could still go on: an edit ends that. */
export const runOf = (s: Pick<Store, 'sim' | 'loaded' | 'doc' | 'source' | 'stepping' | 'test'>, id: DocId): string | null => {
  if (!s.sim || s.loaded?.doc !== id || !isUnderWay(s.sim) || s.loaded.source !== (id === s.doc ? s.source : sourceOf(id))) return null;
  if (s.loaded.challenge && s.loaded.challenge.test !== (id === s.doc ? s.test : works.get(id)?.test ?? 0)) return null;
  return s.sim.state === 'running' || (s.stepping && s.sim.state === 'paused') ? 'running' : whereabouts(s.sim);
};

/** The program to show beside the editor, as a text and the addresses of its lines: the one in the machine if it is live, otherwise the last one without errors. */
export const shownProgram = (s: Pick<Store, 'sim' | 'loaded' | 'source' | 'doc' | 'test' | 'assembled' | 'assembledFor'>): { source: string; result: AssembleResult | null } =>
  isLive(s) ? s.loaded! : { source: s.assembledFor ?? '', result: s.assembled };

export const lineForAddress = (r: AssembleResult | null, addr: number): number | null => {
  if (!r) return null;
  const v = r.address_map[String(addr >>> 0)];
  return typeof v === 'number' ? v : null;
};

export const addressesForLine = (r: AssembleResult | null, line: number): number[] =>
  r ? Object.entries(r.address_map).filter(([, l]) => l === line).map(([a]) => Number(a)) : [];

/** The program's word at an address; `start` is that of its first one. */
export const wordAt = (r: AssembleResult | null, addr: number, start: number): number | null => {
  if (!r) return null;
  const i = ((addr >>> 0) - start) / 4;
  const w = r.machine_code[i];
  return w ? parseInt(w.hex, 16) >>> 0 : null;
};

/** A state of the simulator and the instruction set that it names. */
const machineOf = (sim: SimState) => ({ sim, isa: isaOf(sim.isa).id });

export const useStudio = create<Store>((set, get) => {
  const report = (e: unknown) => {
    if (e instanceof EngineError && e.kind === 'stopped') return; // the engine's status says so already
    set({ notice: { kind: 'error', text: e instanceof Error ? e.message : String(e), offline: unreachable(e) || undefined } });
  };
  /** Whether an answer is about one request only, and not about the simulator as a whole. */
  const isRefusal = (e: unknown) => e instanceof EngineError && e.kind === 'refused';
  /**
   * For a command that begins now: reports what went wrong, unless the simulator refused something for a program that is no
   * longer in the editor. An edit that gives the program another id does not count as leaving it.
   */
  const reporter = () => {
    const { doc } = get(), visit = visits;
    return (e: unknown) => { if (!isRefusal(e) || visit === visits || get().doc === doc) report(e); };
  };

  const accept = (s: SimState) => {
    const before = get().sim;
    const printed = (state: SimState | null) => state ? state.output.length + (state.output_dropped ?? 0) : 0;
    const outputGrew = printed(s) > printed(before);
    // A paused state can carry a message too (the run's step limit); show each new one once.
    const fresh = s.error && s.error !== before?.error ? s.error : null;
    set({ prev: before, ...machineOf(s), changeTick: get().changeTick + 1 });
    if (isAway(get())) return; // what follows is for somebody who looks at this program
    set({
      consoleUnread: get().consoleUnread || (outputGrew && get().inspector !== 'console'),
      inspector: s.state === 'input_wait' ? 'console' : get().inspector,
      notice: s.state === 'error' && s.error ? { kind: 'error', text: s.error }
        : s.state === 'paused' && fresh ? { kind: 'info', text: fresh }
        : get().notice,
    });
  };

  /** Where the program stops: at the first instruction of each line with a breakpoint. */
  const breakpointAddresses = () => {
    const { result } = shownProgram(get());
    return get().breakpoints.flatMap((l) => addressesForLine(result, l).slice(0, 1));
  };

  /** Those of a program that is not in the machine wait until it is loaded. */
  const syncBreakpoints = async () => {
    if (!get().assembled || isAway(get())) return;
    try { await engine.setBreakpoints(breakpointAddresses()); } catch { /* reported by the next call */ }
  };

  const sayStuck = () => set({ notice: { kind: 'info', text: 'The simulator was assembling this program when it was stopped, so it has not tried again. Edit the program, or press Run to try once more.' } });

  /** A link names something that does not exist. What was in the editor stays there, and must not pass for what was meant. */
  const sayUnknown = (what: keyof typeof LISTS, id: string) => {
    const { page, href } = LISTS[what], letters = [...id], name = letters.length > MOST_OF_AN_ID ? `${letters.slice(0, MOST_OF_AN_ID).join('')}…` : id;
    set({ notice: { kind: 'info', text: `There is no ${what} called “${name}”. All ${what}s are on ${page}.`, link: { href, text: `See the ${what}s` } } });
  };

  const restoreConfig = async () => {
    const saved = safeGet(CONFIG_KEY);
    if (!saved && !ownConfig) return;
    try {
      const { config } = await engine.setConfig(saved ? JSON.parse(saved) : ownConfig);
      if (config) ownConfig = config;
    } catch (e) {
      if (e instanceof EngineError && e.kind !== 'refused') throw e;
      safeSet(CONFIG_KEY, ''); // not a configuration this simulator knows
    }
  };

  /**
   * Gives the simulator the settings for what the machine holds now: those of its challenge, or else the learner's. Called
   * right after the answer that the program is there, so that they come before whatever is asked next, and no earlier run
   * is timed again with them. They are never saved.
   */
  const giveConfig = async () => {
    const config = timedIn(get())?.timing ?? null, next = config ?? ownConfig;
    if (givenConfig === config) return;
    givenConfig = config;
    if (!next) return;
    try {
      const s = await engine.setConfig(next);
      set({ ...machineOf(s), changeTick: get().changeTick + 1 });
    } catch (e) {
      if (givenConfig === config) givenConfig = undefined; // otherwise others were given since
      throw e;
    }
  };

  /** Takes the program out of the machine. */
  const emptyMachine = async () => {
    const s = await engine.reset();
    set({ loaded: null });
    const given = giveConfig();
    accept(s);
    await given;
  };

  /** Whenever the engine becomes ready: takes its state as it is, since one that restarted holds no program or breakpoints. */
  const sync = async (fresh: boolean) => {
    try {
      if (fresh) {
        givenConfig = null; // at once: a program that was asked for meanwhile can arrive before the answer
        await restoreConfig();
      }
      const own = givenConfig === null, s = await engine.state();
      if (own && s.config) ownConfig = s.config;
      if (givenConfig === undefined && !ownConfig) {
        // A server that an earlier page has used: it can still have the settings of a challenge
        try { ownConfig = JSON.parse(safeGet(CONFIG_KEY) || 'null'); } catch { /* not a configuration */ }
        if (!ownConfig) { givenConfig = null; ownConfig = s.config ?? null; }
      }
      set({ ...machineOf(s), prev: null, changeTick: get().changeTick + 1, loaded: s.state === 'idle' ? null : get().loaded });
      const { source, doc } = get();
      if (lostLink?.doc === doc && lostLink.source === source) { await get().openLink(lostLink.link); return; }
      if (isStuckOn(source)) {
        sayStuck();
      } else if (source !== answeredFor) await get().assemble();
      await syncBreakpoints();
    } catch { /* interrupted again; the next "ready" does this over */ }
  };

  /** Also stops an autoStep() that still waits for the program to be loaded. */
  const stopStepping = () => {
    walks++;
    if (get().stepping) set({ stepping: false });
  };

  /** Whether automatic steps end where the machine is now. */
  const stopsHere = () => {
    const { sim } = get();
    return sim?.state === 'finished' || sim?.state === 'error' || (sim?.state === 'paused' && breakpointAddresses().includes(sim.pc));
  };

  /**
   * Puts the program at its start, or the machine if it holds an earlier text of this program and this one has errors. True
   * if the program is there and still the one to run.
   */
  const startOver = async (): Promise<boolean> => {
    const { doc } = get(), tell = reporter();
    try {
      const r = get().assembledFor === get().source ? get().assembled : await get().assemble();
      if (get().doc !== doc) return false;
      if (r) return await loadProgram(r, get().source);
      if (isAway(get())) return false;
      await emptyMachine();
    } catch (e) { set({ busy: false }); tell(e); }
    return false;
  };

  /** Has the program in the machine, from its start if it had ended. False if it cannot, or if the program was changed meanwhile. */
  const readyToGoOn = async (): Promise<boolean> => {
    if (!(await get().ensureLoaded())) return false;
    const st = get().sim?.state;
    if (st !== 'finished' && st !== 'error') return true;
    return startOver();
  };

  /** A run of a program that is no longer in the editor is being paused, and in nobody's way. */
  const isRunning = () => get().sim?.state === 'running' && isLive(get());

  /** Takes away a hint that was there when a command began, but not one that came with it. */
  const forgetHint = (before: Store['notice']) => { if (before?.kind === 'info' && get().notice === before) set({ notice: null }); };

  /** After a change of the program: a run of the old one has nothing left to show. */
  const endOldRun = () => {
    stopStepping();
    if (get().sim?.state === 'running' && !isLive(get())) void get().pause();
  };

  /** The engine stopped or starts anew: the machine and its program are gone. */
  const forgetMachine = () => {
    if (get().stepping) stopStepping(); // one that waits for the simulator to start goes on waiting
    const { sim, loaded } = get();
    if (!sim) return;
    set({ sim: null, prev: null, loaded: null });
    if (loaded && isUnderWay(sim)) set({ notice: { kind: 'info', text: `The simulator stopped, so the run of ${loaded.name} is over.` } });
  };

  const newest = (): Doc => {
    for (;;) {
      const { active } = visible(docs.layout, false), doc = docs.get(active);
      if (doc) return doc;
      docs.close(active); // deleted in another browser tab before this one looked at it
    }
  };
  const lists = () => {
    const open = docs.open(), unsaved = docs.unsaved(), others = docs.list().filter((d) => !open.some((o) => o.id === d.id));
    const own = new Set([...open, ...others].filter((d) => !docs.isUnchanged(d.id)).map((d) => d.name.toLowerCase()));
    const listed = ({ id, name, changed, origin }: Doc): Listed => {
      const as = docs.isUnchanged(id) && own.has(name.toLowerCase()) ? AS_IT_CAME[origin.kind] : '';
      return { id, name, label: name + (as ?? ''), changed, unsaved: unsaved.some((u) => u.id === id), challenge: origin.kind === 'challenge' ? origin.id : null };
    };
    return { open: open.map(listed), others: others.map(listed), unsaved };
  };

  /** A program has gone on under another id. */
  const follow = (was: DocId, id: DocId) => {
    if (was === id) return;
    former.set(id, was);
    const work = works.get(was), { doc, loaded } = get();
    if (work) { works.delete(was); works.set(id, work); }
    set({ doc: doc === was ? id : doc, loaded: loaded?.doc === was ? { ...loaded, doc: id } : loaded });
  };

  /** `other` is the id that the text of the other browser tab has. */
  const sayTwo = (was: string, now: string, other: DocId) => {
    const where = docs.open().some((d) => d.id === other) ? 'open beside it' : 'kept too';
    set({ notice: { kind: 'info', text: `${was} was changed in another browser tab too. Your text is now ${now}, and the other one is ${where}.` } });
  };

  /** What the page shows after a change of the program in the editor. */
  const changed = (was: DocId, { id, saved }: Kept) => {
    follow(was, id);
    const { name } = docs.get(id)!, { fileName, loaded, open, own } = get();
    if (saved === 'changed-elsewhere') sayTwo(fileName, name, was);
    // Not at every key: the list reads all programs
    const known = open.find((o) => o.id === id);
    if (own === docs.isUnchanged(id) || known?.name !== name || known.unsaved !== (saved === 'full' || saved === 'refused')) {
      set({ fileName: name, own: !docs.isUnchanged(id), loaded: loaded?.doc === id ? { ...loaded, name } : loaded, ...lists() });
    }
  };

  /** Stores what waited for room, after something was deleted. What it returns are the words for sayTwo(), if they are needed. */
  const fillRoom = (): Parameters<typeof sayTwo> | null => {
    const names = new Map(docs.unsaved().map((u) => [u.id, u.name]));
    let twice: Parameters<typeof sayTwo> | null = null;
    for (const kept of docs.saveUnsaved()) {
      if (kept.was === get().doc) { changed(kept.was, kept); continue; }
      follow(kept.was, kept.id);
      if (kept.saved === 'changed-elsewhere') twice = [names.get(kept.was)!, docs.get(kept.id)!.name, kept.was];
    }
    return twice;
  };

  /** Has the program in the editor assembled, once there is a pause in the changes. The run of its earlier text ends. */
  const assembleSoon = () => {
    if (assembleTimer) clearTimeout(assembleTimer);
    assembleTimer = setTimeout(() => { void get().assemble(); }, 450);
    endOldRun();
  };

  /** The challenge that a program is for, by its name, also if this page does not have it. */
  const taskOf = (doc: DocId): string | null => { const origin = docs.get(doc)?.origin; return origin?.kind === 'challenge' ? origin.id : null; };

  /**
   * The files of these challenges say something else now, are gone, or are here for the first time. So what was known of
   * their tests holds no more, and the machine does not go on with a program for one of them.
   */
  const forgetTests = (names: string[]) => {
    const anew = { test: 0, checked: null, hints: 0 }, { open, others, challenge, loaded } = get();
    set({ fromFiles: docs.fromFiles() });
    for (const p of [...open, ...others]) if (p.challenge !== null && names.includes(p.challenge)) Object.assign(works.get(p.id) ?? {}, anew);
    if (challenge !== null && names.includes(challenge)) set(anew);
    if (!loaded || !names.includes(loaded.challenge?.id ?? taskOf(loaded.doc) ?? '')) return;
    stopStepping();
    set({ loaded: null }); // at once, so that Run loads the program as the new tests begin it
    void emptyMachine().catch(report);
  };

  /** Opens a challenge from the text of its file, once the simulator has read that. */
  const openChallengeFile = async (file: string, text: string): Promise<boolean> => {
    const since = docs.era(), wait: Store['notice'] = { kind: 'info', text: `${file} opens as soon as the simulator is ready.` };
    const refuse = (why: string) => { set({ notice: { kind: 'error', text: `${file} ${why}` } }); return false; };
    if (get().engineStatus.phase !== 'ready') set({ notice: wait });
    let read;
    try { read = await engine.readChallenge(text); } catch (e) {
      if (e instanceof EngineError && e.kind === 'stopped') return refuse('was not opened, because the simulator stopped meanwhile. Open it again once the simulator is ready.');
      if (!isRefusal(e)) { report(e); return false; }
      return refuse(`cannot be opened as a challenge: ${(e as Error).message.replace(/\.?$/, '.')}`);
    }
    if (get().notice === wait) set({ notice: null });
    if (docs.era() !== since) return false; // all work was deleted meanwhile
    const { challenge: { starter, solution: _, ...spec }, timing } = read, name = nameOf(spec); // nobody has the files of its solutions
    if (challengeOf(name) && !docs.fromFiles().some((c) => nameOf(c.spec) === name)) return refuse(`has the id “${spec.id}”, which a challenge of this site has. Give yours another one.`);
    const { before, changed: another, saved } = docs.keepChallenge({ spec, timing, starter: starter ?? isaOf(spec.isa).newFile });
    if (another || !before) forgetTests([name]); else set({ fromFiles: docs.fromFiles() });
    docs.openChallenge(name);
    leaveLink();
    void bring();
    if (saved !== 'saved') set({ notice: { kind: 'error', text: `This browser ${saved === 'full' ? 'has no room left' : 'does not allow this page to store anything'}, so “${spec.title}” is gone when you close this page.` } });
    else if (another && before!.spec.title !== spec.title) set({ notice: { kind: 'info', text: `“${spec.title}” has the same id as “${before!.spec.title}”, “${spec.id}”, and took its place.` } });
    return true;
  };

  /** After all programs were deleted: nothing of them stays in the page or in the machine. */
  const forgetAll = async () => {
    leaveLink();
    set({ deleted: null, solved: {}, fromFiles: [] });
    void bring();
    works.clear(); // also what bring() has just put aside: a challenge is opened again under the same id
    if (!get().loaded) return;
    try { await emptyMachine(); } catch (e) { report(e); }
  };

  /** Shows what other browser tabs have made of the programs. One that nobody sees does so when it is looked at again. */
  const catchUp = () => {
    if (document.visibilityState === 'hidden') return;
    if (docs.clearedElsewhere()) { void forgetAll(); return; }
    const others = docs.refreshChallenges();
    if (others.length) { forgetTests(others); void bring(); }
    const { doc, source: before, loaded } = get(), taken = docs.catchUp().includes(doc);
    set({ ...lists(), own: !docs.isUnchanged(doc), solved: docs.solved() });
    if (!taken) return;
    const { name, source, breakpoints } = newest();
    set({ fileName: name, source, breakpoints, loaded: loaded?.doc === doc ? { ...loaded, name } : loaded });
    if (source !== before) { leaveLink(); assembleSoon(); }
    if (isLive(get())) void syncBreakpoints();
  };

  /** The address of a link stands for its example or challenge only until the learner goes on to something else: opened again, it would hide that. */
  const leaveLink = () => {
    linkLeft = true;
    const { pathname, search } = window.location, query = new URLSearchParams(search);
    if (!query.has('example') && !query.has('challenge')) return;
    for (const key of ['example', 'challenge', 'step', 'input', 'tab']) query.delete(key);
    window.history.replaceState(null, '', pathname + (query.size ? `?${query}` : ''));
  };

  /** Puts the program that is in front in the editor, as it was left. Resolves when it has been assembled, if it had to be. */
  const bring = async (): Promise<void> => {
    const { id, name, source, breakpoints, origin } = newest(), before = get();
    if (id !== before.doc) {
      visits++;
      if (assembleTimer) clearTimeout(assembleTimer); // it is for the other one
      const { assembled, assembledFor, problems, seed, test, checked: said, hints, folded } = before;
      works.set(before.doc, { assembled, assembledFor, problems, seed, test, checked: said, hints, folded, answeredFor });
      const { answeredFor: answered, ...work } = works.get(id) ?? NO_WORK;
      answeredFor = answered;
      set({ ...work, notice: before.notice?.offline ? before.notice : null });
    }
    const challenge = origin.kind === 'challenge' && challengeIn(before, origin.id) ? origin.id : null;
    set({ doc: id, fileName: name, source, breakpoints, challenge, own: !docs.isUnchanged(id), ...lists() });
    if (id !== before.doc || source !== before.source) endOldRun();
    if (source === answeredFor) { await syncBreakpoints(); return; }
    if (isStuckOn(source)) sayStuck();
    else await get().assemble();
  };

  /**
   * Loads an assembled program, or throws and leaves the machine as it was. False if the program was edited, or another one
   * opened or loaded, before this was done: what was to follow must not happen to a program that nobody sees.
   */
  const loadProgram = async (r: AssembleResult, source: string): Promise<boolean> => {
    lostLink = null;
    const { seed, doc, fileName: name, challenge: id, test } = get(), challenge = id === null ? null : { id, test };
    const task = taskOf(doc), specNow = () => (task === null ? null : challengeIn(get(), task)?.spec ?? null), spec = specNow();
    loading = doc;
    const s = await (challenge ? engine.loadTest(source, spec!, test) : engine.load(r, seed)).finally(() => { loading = null; });
    if (specNow() !== spec) { // the file of its challenge was opened, replaced or removed meanwhile
      if (get().doc === doc && get().source === source) return loadProgram(r, source);
      await emptyMachine();
      return false;
    }
    const loaded: Loaded = { doc, name, source, result: r, seed, challenge }, before = get(), { sim: old } = before;
    set({ loaded, prev: null, ...machineOf(s), changeTick: get().changeTick + 1, consoleUnread: false });
    const given = giveConfig();
    // One that had ended can be run again, but where one had been stopped is lost
    const givenUp = old && isUnderWay(old) && isAway(before) && before.loaded!.doc !== doc;
    if (givenUp) set({ notice: { kind: 'info', text: `The machine now holds ${name}. ${before.loaded!.name} was ${whereabouts(old)}.` } });
    else if (doc === get().doc) set({ notice: null });
    try { await given; } catch (e) {
      if (get().loaded === loaded) set({ loaded: null }); // loaded again before it runs, with its settings
      throw e;
    }
    await syncBreakpoints();
    return get().loaded?.result === r && isLive(get()); // not the object: another browser tab may have changed its name
  };

  return {
    // As the page is made in advance: what the browser keeps comes with init()
    doc: '', fileName: isaOf().examples[0].file, source: isaOf().examples[0].source, own: false,
    open: [{ id: '', name: isaOf().examples[0].file, label: isaOf().examples[0].file, unsaved: false, changed: 0, challenge: null }], others: [], unsaved: [], deleted: null,
    challenge: null, test: 0, checked: null, hints: 0, folded: false, solved: {}, fromFiles: [], lineAsked: null,
    assembled: null, assembledFor: null, problems: [], loaded: null,
    sim: null, prev: null, changeTick: 0, isa: isaOf().id,
    breakpoints: [], seed: null, engineStatus: { phase: 'starting' }, busy: false, stepping: false, speed: 1, applying: false, notice: null, consoleUnread: false,
    theme: 'light', inspector: 'registers',

    init: () => {
      docs = openDocuments();
      set({ solved: docs.solved(), fromFiles: docs.fromFiles() });
      const theme = (document.documentElement.dataset.theme as Theme) || 'light';
      set({ theme });
      const speed = Number(safeGet(SPEED_KEY));
      if (SPEEDS.some((s) => s === speed)) set({ speed });
      engine.start({
        onState: accept,
        onStatus: (status) => {
          set({ engineStatus: status });
          if (status.phase === 'ready') {
            if (get().notice?.offline) set({ notice: null });
            void sync(status.fresh);
          }
          else if (status.phase === 'starting' || status.phase === 'failed') forgetMachine();
          else if (status.phase === 'offline') set({ notice: { kind: 'error', text: status.message, offline: true } });
        },
      });
      const link = new URLSearchParams(window.location.search);
      window.addEventListener('storage', (e) => { if (isProgramKey(e.key)) catchUp(); });
      document.addEventListener('visibilitychange', catchUp); // a tab that sleeps can miss the others
      // Back leads to addresses from before that; once the router has read this one
      window.addEventListener('popstate', () => { setTimeout(() => { if (linkLeft) leaveLink(); }); });
      if (link.get('example') || link.get('challenge')) void get().openLink(link);
      else void bring();
    },

    setSource: (text, lines) => {
      const { doc, breakpoints: before } = get(), live = isLive(get());
      const kept = docs.edit(doc, text, lines)!; // the one in the editor is always there
      set({ source: text, breakpoints: lines && lines.join() !== before.join() ? lines : before });
      changed(doc, kept);
      leaveLink();
      if (!live && isLive(get())) void syncBreakpoints(); // undone: those set meanwhile were for other lines
      assembleSoon();
    },

    show: (id) => {
      if (docs.show(id)) leaveLink(); // otherwise it was deleted in another browser tab
      void bring();
    },

    openExample: (id) => {
      const doc = docs.openExample(id, get().isa);
      if (!doc) return;
      leaveLink();
      // The output and the profile of a run that has begun stay until this program is run
      const { sim } = get(), keep = !!sim && !!whereabouts(sim);
      void bring().then(() => { if (!keep && get().doc === doc && loading !== doc && !isLive(get())) void get().reset(); });
    },

    newFile: () => {
      docs.openNew(get().isa);
      leaveLink();
      void bring();
    },

    openFile: async (file) => {
      const refuse = (why: string) => { set({ notice: { kind: 'error', text: `${file.name} ${why}` } }); return false; };
      const task = /\.toml$/i.test(file.name);
      if (file.size > LARGEST_FILE) return refuse(`is too large to be a ${task ? 'challenge' : 'program'}.`);
      let bytes;
      try { bytes = await file.arrayBuffer(); } catch { return refuse('could not be read.'); }
      const text = task ? utf8In(bytes) : textIn(bytes);
      if (text === null) return refuse(task ? 'is not UTF-8. Save it with that encoding.' : 'is not a text file, so it cannot be a program.');
      if (task) return openChallengeFile(file.name, text);
      const has = (name: string) => challengeIn(get(), name) !== null, { source, challenge } = withoutResult(text, has), known = challenge !== null && has(challenge);
      docs.openFile(file.name, source, known ? challenge : null);
      leaveLink();
      void bring();
      if (challenge !== null && !known) set({ notice: { kind: 'info', text: `${file.name} is for the challenge “${challenge}”, which this page does not have. If you have a file of that challenge, open it first.` } });
      return true;
    },

    removeChallenge: (name) => {
      const entry = challengeIn(get(), name), { open, others } = get(), draft = [...open, ...others].find((p) => p.challenge === name && p.changed);
      if (!entry) return;
      docs.removeChallenge(name);
      forgetTests([name]);
      void bring();
      set({ notice: { kind: 'info', text: `“${entry.spec.title}” is removed.${draft ? ` Your program ${draft.name} stays under My programs.` : ''}` } });
      const twice = fillRoom(); // after that sentence: what it has to say of a program matters more
      set(lists());
      if (twice) sayTwo(...twice);
    },

    openChallenge: (id) => {
      if (docs.openChallenge(id) === null) return false;
      leaveLink();
      void bring();
      return true;
    },

    setTest: (test) => {
      const { challenge } = get();
      if (challenge === null || test === get().test || !challengeIn(get(), challenge)!.spec.test[test]) return;
      set({ test });
      endOldRun();
    },

    check: async () => {
      const { challenge: id, source, checked } = get();
      if (id === null || checked?.running) return;
      const { spec } = challengeIn(get(), id)!, since = docs.era(), run = ++checks, results: TestResult[] = [];
      /** The program can be in the editor or not by now, and have another id. */
      const say = (running: boolean) => {
        const now: Checked = { run, source, results: [...results], running };
        if (get().checked?.run === run) { set({ checked: now }); return; }
        for (const work of works.values()) if (work.checked?.run === run) work.checked = now;
      };
      set({ checked: { run, source, results: [], running: true } });
      try {
        while (results.length < spec.test.length) {
          const result = await engine.check(source, spec, results.length);
          results.push(result);
          say(true);
          // No test can run, or each of the others would take as long as this one, which did not end
          if (result.status === 'not-built' || (result.costs?.instructions ?? 0) > (spec.stop_after ?? STOP_AFTER)) break;
        }
      } catch (e) { report(e); }
      say(false);
      if (results.length < spec.test.length || results.some((r) => r.status !== 'passed') || challengeIn(get(), id)?.spec !== spec) return;
      const kept = docs.solve(id, { version: spec.version, source, costs: results[measuredTest(spec)].costs! }, since);
      if (kept === null) return; // all work was deleted meanwhile, perhaps in another browser tab
      set({ solved: docs.solved() });
      if (kept !== 'saved') set({ notice: { kind: 'error', text: `“${spec.title}” is solved, but this browser ${kept === 'full' ? 'has no room left' : 'does not allow this page to store anything'}, so that is forgotten when you close this page.` } });
    },

    stepThrough: async (test) => {
      if (get().busy) return;
      stopStepping();
      get().setTest(test);
      set({ busy: true });
      // One that is there but has begun goes back to its start
      if (isLive(get()) && get().sim?.state !== 'loaded') await startOver();
      else await get().ensureLoaded();
      set({ busy: false });
    },

    startAgain: () => {
      const { doc, fileName: name, source, own, deleted: before } = get(), deleted = docs.startAgain(doc);
      leaveLink();
      if (!deleted) {
        void bring();
        if (own) set({ notice: { kind: 'info', text: `${name} was changed in another browser tab, so it did not start over.${get().source === source ? '' : ' This is how it is there.'}` } });
        return;
      }
      const twice = fillRoom();
      set({ solved: docs.solved(), checked: null, deleted: { ...deleted, front: true, before, startedAgain: true } });
      void bring();
      if (twice) sayTwo(...twice);
    },

    showHint: () => set({ hints: get().hints + 1 }),
    setFolded: (folded) => set({ folded }),
    goToLine: (line) => set({ lineAsked: line }),

    duplicate: () => {
      const { fileName: name, source, breakpoints, doc } = get(), { isa, origin } = docs.get(doc)!;
      docs.add({ name, source, breakpoints, isa, origin: origin.kind === 'challenge' ? { kind: 'new' } : origin }); // a challenge has one draft
      leaveLink();
      void bring();
    },

    rename: (id, name) => {
      const before = docs.get(id)?.name, kept = docs.rename(id, name);
      if (kept === 'empty' || kept === 'taken') return kept;
      if (kept && id === get().doc) changed(id, kept);
      else if (kept) {
        follow(id, kept.id);
        const { loaded } = get(), { name: now } = docs.get(kept.id)!;
        set({ loaded: loaded?.doc === kept.id ? { ...loaded, name: now } : loaded, ...lists() });
        if (kept.saved === 'changed-elsewhere') sayTwo(before!, now, id);
      }
      return null;
    },

    close: (id = get().doc) => {
      const front = id === get().doc, doc = docs.isUnchanged(id) ? null : docs.get(id);
      docs.close(id);
      leaveLink();
      void bring();
      if (!doc) return;
      // Another browser tab has deleted it, and its text was only here
      if (!docs.list().some((d) => d.id === id)) { set({ deleted: { doc, versions: [], front, before: get().deleted } }); return; }
      if (get().notice || safeGet(CLOSED_KEY)) return;
      safeSet(CLOSED_KEY, 'yes');
      set({ notice: { kind: 'info', text: `${doc.name} is closed, not deleted: it is still under My programs.` } });
    },

    remove: (id = get().doc) => {
      const front = id === get().doc, own = !docs.isUnchanged(id), name = docs.get(id)?.name, deleted = docs.remove(id), twice = fillRoom();
      leaveLink();
      set({ solved: docs.solved() });
      void bring(); // takes the notices of the program away that was there
      if (deleted?.doc.origin.kind === 'challenge') works.delete(id); // it can be opened anew under the same id
      if (twice) sayTwo(...twice);
      if (deleted) set({ deleted: { ...deleted, front, before: get().deleted } });
      else if (own && name) set({ notice: { kind: 'info', text: `${name} was changed in another browser tab, so it is closed here and not deleted.` } });
    },
    undoDelete: () => {
      const { deleted } = get();
      if (!deleted) return;
      const { id } = docs.restore(deleted);
      set({ deleted: deleted.before, solved: docs.solved() });
      // A challenge can be in the editor as it starts, and then this is its draft
      if (!deleted.front && id !== get().doc) { set(lists()); return; }
      docs.show(id);
      void bring();
    },
    forgetDeleted: () => set({ deleted: null }),

    removeAll: async () => {
      docs.removeAll();
      await forgetAll();
    },

    refresh: () => set(lists()),

    assemble: () => assembling ??= (async () => {
      let source = '';
      try {
        for (;;) {
          source = get().source;
          let r: AssembleResult;
          try { r = await engine.assemble(source); } catch (e) {
            if (isRefusal(e) && get().source !== source) continue; // the newest text has not been asked about yet
            throw e;
          }
          answeredFor = source;
          stuckOn.delete(source);
          if (get().source !== source) continue; // edited meanwhile, or another program: only the newest text counts
          set({ problems: r.errors });
          if (!r.errors.length) set({ assembled: r, assembledFor: source });
          return r.errors.length ? null : r;
        }
      } catch (e) {
        // Problems of an older text say nothing about this one, which is assembled when the simulator is back
        if (!unreachable(e) && get().source === source) { set({ problems: [] }); answeredFor = null; }
        if (e instanceof EngineError && e.begun) stuckOn.add(source);
        report(e);
        return null;
      } finally {
        assembling = null;
      }
    })(),

    ensureLoaded: async () => {
      const { loaded, seed, sim, doc } = get(), tell = reporter();
      const outdated = sim?.state === 'loaded' && loaded?.seed !== seed; // a program that has begun keeps its seed to the end
      if (isLive(get()) && !outdated) return true;
      const r = get().assembledFor === get().source ? get().assembled : await get().assemble();
      if (get().doc !== doc) return false;
      if (!r) {
        // Without problems to point at, assemble() has already said what went wrong
        const n = get().problems.length;
        if (n && !get().notice?.offline) set({ notice: { kind: 'error', text: `Fix ${n === 1 ? 'the error' : `the ${n} errors`} in the editor before running.` } });
        return false;
      }
      try { return await loadProgram(r, get().source); } catch (e) { set({ busy: false }); tell(e); return false; }
    },

    // The shortcuts come here too, when the buttons are disabled
    step: async () => {
      if (get().busy || get().stepping || isRunning()) return;
      const { notice } = get(), tell = reporter();
      set({ busy: true });
      try {
        if (!(await get().ensureLoaded())) { set({ busy: false }); return; }
        const st = get().sim?.state;
        if (st === 'finished' || st === 'error') { set({ busy: false, notice: { kind: 'info', text: 'The program has ended. Reset to run it again, or step back to look around.' } }); return; }
        if (st === 'input_wait') { set({ busy: false, inspector: 'console' }); return; }
        forgetHint(notice);
        accept(await engine.step());
      } catch (e) { tell(e); }
      set({ busy: false });
    },

    stepBack: async () => {
      if (get().busy || get().stepping || !isLive(get()) || get().sim?.state === 'running') return;
      const tell = reporter();
      set({ busy: true });
      try {
        const s = await engine.stepBack();
        if (!get().notice?.offline) set({ notice: null }); // it was about where the program had come to
        accept(s);
      } catch (e) { tell(e); }
      set({ busy: false });
    },

    autoStep: async () => {
      if (get().busy || get().stepping || isRunning()) return;
      const walk = ++walks, { notice } = get(), tell = reporter();
      set({ busy: true });
      let ready = false;
      try { ready = await readyToGoOn(); } catch (e) { tell(e); }
      set({ busy: false });
      if (!ready || walk !== walks || !isLive(get())) return; // edited, reset or replaced meanwhile
      forgetHint(notice);
      set({ stepping: true });
      if (get().sim?.state === 'input_wait') set({ inspector: 'console' });
      const goesOn = () => get().stepping && walk === walks;
      while (goesOn()) {
        const began = performance.now();
        if (get().sim?.state !== 'input_wait') {
          atStep = engine.step().then(accept, (e) => { if (goesOn()) stopStepping(); tell(e); });
          await atStep;
          if (goesOn() && stopsHere()) stopStepping();
        }
        // In short waits, so that another speed counts at once
        for (let left = 1; goesOn() && left > 0;) {
          left = began + 1000 / get().speed - performance.now();
          if (left > 0) await new Promise((done) => setTimeout(done, Math.min(left, 100)));
        }
      }
    },

    setSpeed: (speed) => {
      safeSet(SPEED_KEY, String(speed));
      set({ speed });
    },

    run: async () => {
      if (get().busy) return;
      const { doc, notice } = get(), tell = reporter();
      if (get().stepping) await get().pause();
      if (get().doc !== doc) return;
      set({ busy: true });
      try {
        if (!(await readyToGoOn())) { set({ busy: false }); return; }
        if (get().sim?.state === 'input_wait') { set({ busy: false, inspector: 'console' }); return; }
        const s = get().sim;
        forgetHint(notice);
        if (s) set({ sim: { ...s, state: 'running', error: null } });
        try { await engine.run(); } catch (e) {
          if (s && get().sim?.state === 'running') set({ sim: s }); // the run never started
          throw e;
        }
      } catch (e) { tell(e); }
      set({ busy: false });
    },

    pause: async () => {
      if (get().stepping) {
        // Between two steps the machine has stopped already. During one, nothing else may begin before its state is here
        stopStepping();
        set({ busy: true });
        await atStep;
        set({ busy: false });
        return;
      }
      try { accept(await engine.pause()); } catch (e) {
        set({ busy: false });
        if (!isRefusal(e) || !isAway(get())) report(e); // the run of a program that was left ends here too
      }
    },

    reset: async () => {
      stopStepping();
      await startOver();
    },

    provideInput: async (value) => {
      if (!isLive(get())) return;
      const tell = reporter();
      try {
        accept(await engine.input(value));
        if (get().stepping && stopsHere()) stopStepping(); // the input ended the syscall, without another step
      } catch (e) { set({ busy: false }); tell(e); }
    },

    toggleBreakpoint: (line) => {
      const has = get().breakpoints.includes(line);
      const breakpoints = has ? get().breakpoints.filter((l) => l !== line) : [...get().breakpoints, line].sort((a, b) => a - b);
      const { doc, source } = get(), kept = docs.edit(doc, source, breakpoints)!;
      set({ breakpoints });
      changed(doc, kept);
      void syncBreakpoints();
    },

    setConfig: async (c) => {
      const from = settingsFrom(get());
      if (from !== null) { set({ notice: { kind: 'info', text: `The pipeline and the caches are set by “${from}” while the machine holds its program.` } }); return; }
      const slow = setTimeout(() => set({ applying: true }), 300);
      try {
        if (givenConfig !== null) void giveConfig().catch(() => {}); // the next answer says what is wrong
        const { message, ...s } = await engine.setConfig(c);
        accept(s);
        if (s.config) { ownConfig = s.config; safeSet(CONFIG_KEY, JSON.stringify(s.config)); }
        if (message) set({ notice: { kind: 'info', text: message } });
      } catch (e) { report(e); }
      clearTimeout(slow);
      set({ applying: false });
    },

    restartEngine: () => engine.restart(),

    setTheme: (t) => {
      document.documentElement.dataset.theme = t;
      safeSet(THEME_KEY, t);
      set({ theme: t });
    },

    setSeed: (seed) => set({ seed }),
    setInspector: (t) => set({ inspector: t, consoleUnread: t === 'console' ? false : get().consoleUnread }),
    dismissNotice: () => set({ notice: null }),

    /**
     * Deep link: ?challenge=sum-array opens the learner's draft beside their programs, or what the challenge starts with.
     * ?example=factorial&step=22&input=5&tab=stack opens an example alone, already stepped to a point.
     */
    openLink: async (p) => {
      const challenge = p.get('challenge');
      if (challenge) {
        const found = docs.openChallenge(challengeInLink(challenge)) !== null;
        setTimeout(leaveLink); // see below; the draft is kept, so a reload needs no link
        void bring();
        if (!found) sayUnknown('challenge', challenge);
        return;
      }
      const id = p.get('example')!, opened = docs.openAlone(id, get().isa), assembled = bring();
      if (!opened) {
        setTimeout(leaveLink); // at the start the router has not taken over the history yet, and Back could not return to this entry
        sayUnknown('example', id);
        return;
      }
      const { doc, source } = get(), tell = reporter(), here = () => get().doc === doc && get().source === source;
      const lost = () => { lostLink = { link: p, doc, source }; };
      set({ busy: true }); // the run controls wait until the program is in place
      try {
        await assembled;
        const r = get().assembledFor === source ? get().assembled : await get().assemble();
        if (!here()) return; // edited, or another program was opened
        if (!r) { lost(); return; }
        if (!(await loadProgram(r, source))) return;
        const s = get().sim as SimState;
        const inputs = (p.get('input') ?? '').split(',').filter((v) => v.length);
        const target = Math.min(5000, Math.max(0, Math.floor(Number(p.get('step') ?? 0)) || 0));
        let cur = s;
        while ((cur.steps ?? 0) < target && cur.state !== 'finished' && cur.state !== 'error') {
          const before = cur;
          if (cur.state === 'input_wait') {
            const v = inputs.shift();
            if (v === undefined) break;
            cur = await engine.input(v);
          } else {
            cur = await engine.step(target - (cur.steps ?? 0));
            if (cur.steps === before.steps) break;
          }
          if (!isLive(get()) || !here()) return;
          set({ prev: before, ...machineOf(cur), changeTick: get().changeTick + 1 });
        }
        const tab = p.get('tab');
        if (tab && [...TABS, ...isaOf(get().isa).panels].some((t) => t.id === tab)) set({ inspector: tab });
        if (cur.state === 'input_wait') set({ inspector: 'console' });
      } catch (e) {
        if (e instanceof EngineError && !isRefusal(e)) lost();
        tell(e);
      } finally {
        set({ busy: false });
      }
    },
  };
});

/** The instruction set of the machine. */
export const useIsa = () => isaOf(useStudio((s) => s.isa));

/** Registers written by the most recent step, from the server when it says, otherwise by diff. */
export function changedRegisters(sim: SimState | null, prev: SimState | null): Map<number, number> {
  const out = new Map<number, number>();
  if (!sim) return out;
  const lc = sim.last_change;
  if (lc?.registers) {
    lc.registers.forEach((n) => out.set(n, lc.old_registers?.[String(n)] ?? prev?.registers?.[n] ?? 0));
    return out;
  }
  if (!prev) return out;
  sim.registers.forEach((v, i) => { if (prev.registers[i] !== v) out.set(i, prev.registers[i]); });
  return out;
}
