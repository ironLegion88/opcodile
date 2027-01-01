'use client';

import { create } from 'zustand';
import type { DocId } from './documents';
import { createEngine, EngineError, type EngineStatus } from './engine';
import { isaOf } from '@/isa';
import type { Example } from '@/isa/types';
import type { AsmProblem, AssembleResult, ConfigPatch, SimState } from './types';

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

/** A program as the browser keeps it. */
interface Program { fileName: string; source: string; exampleId: string | null; breakpoints: number[] }

/** What the machine was loaded with: whose program, its name and text, what the assembler made of it, and its seed. */
export interface Loaded { doc: DocId; name: string; source: string; result: AssembleResult; seed: number | null }

interface Store {
  fileName: string;
  source: string;
  exampleId: string | null;
  /** Which program this is. Another one that is opened has another id, also with the same text; an edit leaves it. */
  doc: DocId;
  /** The user's own program that another one has taken the place of, until it is brought back or let go. */
  replaced: Program | null;

  assembled: AssembleResult | null;
  assembledFor: string | null;
  problems: AsmProblem[];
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
  notice: { kind: 'error' | 'info'; text: string; offline?: boolean } | null;
  consoleUnread: boolean;

  theme: Theme;
  /** The id of the inspector's tab: one of `TABS`, or of a panel of the instruction set. */
  inspector: string;

  init: () => void;
  /** `breakpoints` are the lines they are on now, if the edit may have moved them. */
  setSource: (text: string, breakpoints?: number[]) => void;
  openExample: (id: string) => void;
  newFile: () => void;
  /** Brings back the replaced program, and keeps the present one in its place if that is the user's own too. */
  undoReplace: () => void;
  forgetReplaced: () => void;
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
  setConfig: (c: ConfigPatch) => Promise<void>;
  restartEngine: () => void;
  setTheme: (t: Theme) => void;
  setInspector: (t: string) => void;
  /** Whether every run of this program gets the same random numbers, and which. */
  setSeed: (seed: number | null) => void;
  dismissNotice: () => void;
  openLink: (p: URLSearchParams) => Promise<void>;
}

const SOURCE_KEY = 'mips-studio.source.v1';
const REPLACED_KEY = 'mips-studio.replaced.v1';
const THEME_KEY = 'mips-studio.theme';
const CONFIG_KEY = 'mips-studio.config.v1';
const SPEED_KEY = 'mips-studio.speed.v1';
const safeGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const safeSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

const NEW_NAME = 'untitled.s';
const programOf = ({ fileName, source, exampleId, breakpoints }: Program): Program => ({ fileName, source, exampleId, breakpoints });
/** The list of breakpoints is a new one each time, so that the editor draws the marks again. */
const programOfExample = (e: Example): Program => ({ fileName: e.file, source: e.source, exampleId: e.id, breakpoints: [...e.breakpoints] });
const saveDraft = (p: Program) => safeSet(SOURCE_KEY, JSON.stringify(programOf(p)));
const savedProgram = (key: string): Program | null => {
  try {
    const p = JSON.parse(safeGet(key) || '{}') as Partial<Program>;
    return typeof p.source === 'string' ? { fileName: p.fileName ?? NEW_NAME, source: p.source, exampleId: p.exampleId ?? null, breakpoints: p.breakpoints ?? [] } : null;
  } catch { return null; } // damaged
};
/** The simulator behind the store. Pages use it directly for what leaves the machine alone: assembling other text, reading memory. */
export const engine = createEngine();

/** Goes up when autoStep() begins and when something stops it, so that each call knows whether it is still wanted. */
let walks = 0;
/** The automatic step that the machine is at, or the last one. It never rejects. */
let atStep: Promise<void> = Promise.resolve();
let assembleTimer: ReturnType<typeof setTimeout> | null = null;
/** The assembly in progress, shared by everyone who asks for one meanwhile. */
let assembling: Promise<AssembleResult | null> | null = null;
/** The last text with an answer from the assembler, whether or not it had errors. */
let answeredFor: string | null = null;
/** A text that was being assembled when the engine was stopped: a new engine is not given it until the user asks. */
let stuckOn: string | null = null;
export const isStuckOn = (source: string) => source === stuckOn;
export const setStuckOn = (source: string) => { stuckOn = source; };
/** A deep link that the engine stopped in the middle of, and the program that it had opened. */
let lostLink: { link: URLSearchParams; doc: DocId; source: string } | null = null;
/** How many programs have been opened. */
let docs = 0;
/** The program that the simulator was last asked to load, until it has answered. */
let loading: DocId | null = null;
/** The program that `assembled` is of. */
let assembledDoc: DocId | null = null;
const unreachable = (e: unknown) => e instanceof EngineError && e.kind === 'unreachable';

/** Whether the machine holds the program in the editor. After an edit it does not, until the program is loaded again. */
export const isLive = (s: Pick<Store, 'sim' | 'loaded' | 'source' | 'doc'>): boolean =>
  !!s.sim && s.sim.state !== 'idle' && !!s.loaded && s.loaded.source === s.source && s.loaded.doc === s.doc;

/** Whether the machine is not at the program in the editor but at another one. An edited program is still the same. */
const isAway = (s: Pick<Store, 'sim' | 'loaded' | 'doc'>): boolean => !!s.sim && s.sim.state !== 'idle' && !!s.loaded && s.loaded.doc !== s.doc;

/** Where a run has come to, as the end of a sentence about its program; null if it has not begun. */
const whereabouts = ({ state, steps }: SimState): string | null => ({
  running: 'still running', paused: `paused at step ${steps ?? 0}`, input_wait: `waiting for input at step ${steps ?? 0}`,
  finished: 'which has finished', error: 'which stopped with an error',
} as Partial<Record<SimState['state'], string>>)[state] ?? null;

/** Whether a run has begun and could still go on. */
const isUnderWay = ({ state }: SimState) => state === 'running' || state === 'paused' || state === 'input_wait';

/** What to say beside the numbers of a run while another program is in the editor; null if they are of this one. */
export const otherRun = (s: Pick<Store, 'sim' | 'loaded' | 'doc'>): string | null => {
  const where = isAway(s) ? whereabouts(s.sim!) : null;
  return where && `The machine still holds ${s.loaded!.name}, ${where}.`;
};

/** The program to show beside the editor, as a text and the addresses of its lines: the one in the machine if it is live, otherwise the last one without errors. */
export const shownProgram = (s: Pick<Store, 'sim' | 'loaded' | 'source' | 'doc' | 'assembled' | 'assembledFor'>): { source: string; result: AssembleResult | null } =>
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
  const examples = () => isaOf(get().isa).examples;
  /** Whether the user has written or changed this program: an example or an empty one can be opened again. */
  const isOwn = ({ source }: Program) => !!source.trim() && source !== isaOf(get().isa).newFile && !examples().some((e) => e.source === source);

  const report = (e: unknown) => {
    if (e instanceof EngineError && e.kind === 'stopped') return; // the engine's status says so already
    set({ notice: { kind: 'error', text: e instanceof Error ? e.message : String(e), offline: unreachable(e) || undefined } });
  };
  const fail = (e: unknown) => { set({ busy: false }); report(e); };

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

  const restoreConfig = async () => {
    const saved = safeGet(CONFIG_KEY);
    if (!saved) return;
    try { await engine.setConfig(JSON.parse(saved)); } catch (e) {
      if (e instanceof EngineError && e.kind !== 'refused') throw e;
      safeSet(CONFIG_KEY, ''); // not a configuration this simulator knows
    }
  };

  /** Whenever the engine becomes ready: takes its state as it is, since one that restarted holds no program or breakpoints. */
  const sync = async (fresh: boolean) => {
    try {
      if (fresh) await restoreConfig();
      const s = await engine.state();
      set({ ...machineOf(s), prev: null, changeTick: get().changeTick + 1, loaded: s.state === 'idle' ? null : get().loaded });
      const { source, doc } = get();
      if (lostLink?.doc === doc && lostLink.source === source) { await get().openLink(lostLink.link); return; }
      if (isStuckOn(source)) {
        set({ notice: { kind: 'info', text: 'The simulator was assembling this program when it was stopped, so it has not tried again. Edit the program, or press Run to try once more.' } });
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
    const { doc } = get();
    try {
      const r = get().assembledFor === get().source ? get().assembled : await get().assemble();
      if (get().doc !== doc) return false;
      if (r) return await loadProgram(r, get().source);
      if (isAway(get())) return false;
      const s = await engine.reset();
      set({ loaded: null });
      accept(s);
    } catch (e) { fail(e); }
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

  /** For a program that was not assembled: the last one that was may have been another. */
  const forgetOtherLines = () => { if (assembledDoc !== get().doc) set({ assembled: null, assembledFor: null }); };

  const setReplaced = (replaced: Program | null) => {
    set({ replaced });
    safeSet(REPLACED_KEY, replaced ? JSON.stringify(replaced) : '');
  };

  /** Puts another program in the editor. The user's own is kept, and one kept earlier stays if there is nothing newer. */
  const replaceWith = (next: Program) => {
    const present = programOf(get());
    if (isOwn(present) && present.source !== next.source) setReplaced(present);
    set({ ...programOf(next), seed: null, doc: String(++docs) });
    endOldRun();
  };

  /**
   * Loads an assembled program, or throws and leaves the machine as it was. False if the program was edited, or another one
   * opened or loaded, before this was done: what was to follow must not happen to a program that nobody sees.
   */
  const loadProgram = async (r: AssembleResult, source: string): Promise<boolean> => {
    lostLink = null;
    const { seed, doc, fileName: name } = get();
    loading = doc;
    const s = await engine.load(r, seed).finally(() => { loading = null; });
    const loaded: Loaded = { doc, name, source, result: r, seed }, before = get(), { sim: old } = before;
    set({ loaded, prev: null, ...machineOf(s), changeTick: get().changeTick + 1, consoleUnread: false });
    // One that had ended can be run again, but where one had been stopped is lost
    const given = old && isUnderWay(old) && isAway(before) && before.loaded!.doc !== doc;
    if (given) set({ notice: { kind: 'info', text: `The machine now holds ${name}. ${before.loaded!.name} was ${whereabouts(old)}.` } });
    else if (doc === get().doc) set({ notice: null });
    await syncBreakpoints();
    return get().loaded === loaded && isLive(get());
  };

  return {
    ...programOfExample(isaOf().examples[0]),
    doc: '0', replaced: null,
    assembled: null, assembledFor: null, problems: [], loaded: null,
    sim: null, prev: null, changeTick: 0, isa: isaOf().id,
    breakpoints: [], seed: null, engineStatus: { phase: 'starting' }, busy: false, stepping: false, speed: 1, applying: false, notice: null, consoleUnread: false,
    theme: 'light', inspector: 'registers',

    init: () => {
      const draft = savedProgram(SOURCE_KEY), replaced = savedProgram(REPLACED_KEY);
      if (draft) set(draft);
      if (replaced && replaced.source !== get().source) set({ replaced }); // a link leaves the draft alone, so it can be both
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
      if (link.get('example')) { void get().openLink(link); return; }
      void get().assemble();
    },

    setSource: (text, lines) => {
      const { breakpoints: before } = get(), live = isLive(get());
      set({ source: text, breakpoints: lines && lines.join() !== before.join() ? lines : before });
      if (!live && isLive(get())) void syncBreakpoints(); // undone: those set meanwhile were for other lines
      saveDraft(get());
      if (assembleTimer) clearTimeout(assembleTimer);
      assembleTimer = setTimeout(() => { void get().assemble(); }, 450);
      endOldRun();
    },

    openExample: (id) => {
      const ex = examples().find((e) => e.id === id);
      if (!ex) return;
      replaceWith(programOfExample(ex));
      set({ notice: null });
      saveDraft(get());
      // The output and the profile of a run that has begun stay until this program is run
      const { doc, sim, loaded } = get(), keep = !!sim && !!whereabouts(sim) && loaded?.source !== ex.source;
      void get().assemble().then(() => { if (!keep && get().doc === doc && loading !== doc && !isLive(get())) void get().reset(); });
    },

    newFile: () => {
      replaceWith({ fileName: NEW_NAME, source: isaOf(get().isa).newFile, exampleId: null, breakpoints: [] });
      saveDraft(get());
      void get().assemble();
    },

    undoReplace: () => {
      const back = get().replaced;
      if (!back) return;
      setReplaced(null);
      replaceWith(back);
      set({ notice: null });
      saveDraft(get());
      void get().assemble();
    },
    forgetReplaced: () => setReplaced(null),

    assemble: () => assembling ??= (async () => {
      let source = '';
      try {
        for (;;) {
          source = get().source;
          const r = await engine.assemble(source);
          answeredFor = source;
          stuckOn = null;
          if (get().source !== source) continue; // edited meanwhile, or another program: only the newest text counts
          set({ problems: r.errors });
          if (r.errors.length) forgetOtherLines();
          else set({ assembled: r, assembledFor: source });
          assembledDoc = get().doc;
          return r.errors.length ? null : r;
        }
      } catch (e) {
        // Problems of an older text say nothing about this one
        if (!unreachable(e)) set({ problems: [] });
        forgetOtherLines();
        if (e instanceof EngineError && e.begun) stuckOn = source;
        report(e);
        return null;
      } finally {
        assembling = null;
      }
    })(),

    ensureLoaded: async () => {
      const { loaded, seed, sim, doc } = get();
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
      try { return await loadProgram(r, get().source); } catch (e) { fail(e); return false; }
    },

    // The shortcuts come here too, when the buttons are disabled
    step: async () => {
      if (get().busy || get().stepping || isRunning()) return;
      const { notice } = get();
      set({ busy: true });
      try {
        if (!(await get().ensureLoaded())) { set({ busy: false }); return; }
        const st = get().sim?.state;
        if (st === 'finished' || st === 'error') { set({ busy: false, notice: { kind: 'info', text: 'The program has ended. Reset to run it again, or step back to look around.' } }); return; }
        if (st === 'input_wait') { set({ busy: false, inspector: 'console' }); return; }
        forgetHint(notice);
        accept(await engine.step());
      } catch (e) { fail(e); }
      set({ busy: false });
    },

    stepBack: async () => {
      if (get().busy || get().stepping || !isLive(get()) || get().sim?.state === 'running') return;
      set({ busy: true });
      try {
        const s = await engine.stepBack();
        if (!get().notice?.offline) set({ notice: null }); // it was about where the program had come to
        accept(s);
      } catch (e) { fail(e); }
      set({ busy: false });
    },

    autoStep: async () => {
      if (get().busy || get().stepping || isRunning()) return;
      const walk = ++walks, { notice } = get();
      set({ busy: true });
      let ready = false;
      try { ready = await readyToGoOn(); } catch (e) { report(e); }
      set({ busy: false });
      if (!ready || walk !== walks || !isLive(get())) return; // edited, reset or replaced meanwhile
      forgetHint(notice);
      set({ stepping: true });
      if (get().sim?.state === 'input_wait') set({ inspector: 'console' });
      const goesOn = () => get().stepping && walk === walks;
      while (goesOn()) {
        const began = performance.now();
        if (get().sim?.state !== 'input_wait') {
          atStep = engine.step().then(accept, (e) => { if (goesOn()) stopStepping(); report(e); });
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
      const { doc, notice } = get();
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
      } catch (e) { fail(e); }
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
      try { accept(await engine.pause()); } catch (e) { fail(e); }
    },

    reset: async () => {
      stopStepping();
      await startOver();
    },

    provideInput: async (value) => {
      if (!isLive(get())) return;
      try {
        accept(await engine.input(value));
        if (get().stepping && stopsHere()) stopStepping(); // the input ended the syscall, without another step
      } catch (e) { fail(e); }
    },

    toggleBreakpoint: (line) => {
      const has = get().breakpoints.includes(line);
      const breakpoints = has ? get().breakpoints.filter((l) => l !== line) : [...get().breakpoints, line].sort((a, b) => a - b);
      set({ breakpoints });
      saveDraft(get());
      void syncBreakpoints();
    },

    setConfig: async (c) => {
      const slow = setTimeout(() => set({ applying: true }), 300);
      try {
        const { message, ...s } = await engine.setConfig(c);
        accept(s);
        if (s.config) safeSet(CONFIG_KEY, JSON.stringify(s.config));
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

    /** Deep link: ?example=factorial&step=22&input=5&tab=stack opens an example already stepped to a point. */
    openLink: async (p) => {
      const ex = examples().find((e) => e.id === p.get('example'));
      if (!ex) return;
      replaceWith(programOfExample(ex));
      const { doc } = get(), here = () => get().doc === doc && get().source === ex.source;
      const lost = () => { lostLink = { link: p, doc, source: ex.source }; };
      set({ busy: true }); // the run controls wait until the program is in place
      try {
        const r = await get().assemble();
        if (!here()) return; // edited, or another program was opened
        if (!r) { lost(); return; }
        if (!(await loadProgram(r, ex.source))) return;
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
        if (e instanceof EngineError && e.kind !== 'refused') lost();
        report(e);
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
