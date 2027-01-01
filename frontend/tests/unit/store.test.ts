import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isaOf } from '@/isa';
import { EXAMPLES } from '@/isa/mips32/examples';
import type { AssembleResult } from '@/lib/types';
import { FakeEngine, machine } from './fake-engine';

const DRAFT = 'mips-studio.source.v1', REPLACED = 'mips-studio.replaced.v1', CONFIG = 'mips-studio.config.v1';
const THREE = 'first\nsecond\nthird';

let storage: Map<string, string>;

/** The app as it opens: a store of its own, with what the browser kept and an address. */
async function open({ draft, config, search = '', ready = true }: { draft?: unknown; config?: unknown; search?: string; ready?: boolean } = {}) {
  vi.resetModules();
  const engine = new FakeEngine();
  vi.doMock('@/lib/engine', async () => ({ ...await vi.importActual<object>('@/lib/engine/types'), createEngine: () => engine }));
  if (draft !== undefined) storage.set(DRAFT, typeof draft === 'string' ? draft : JSON.stringify(draft));
  if (config !== undefined) storage.set(CONFIG, JSON.stringify(config));
  vi.stubGlobal('window', { location: { search } });
  const { useStudio, ...rest } = await import('@/lib/store');
  const { EngineError } = await import('@/lib/engine');
  const app = () => useStudio.getState();
  app().init();
  if (ready) engine.status({ phase: 'ready', fresh: true });
  await settled();
  return { ...rest, app, engine, EngineError };
}

/** The app with this program in the editor. */
const openWith = (source: string, breakpoints: number[] = []) =>
  open({ draft: { fileName: 'test.s', source, exampleId: null, breakpoints } });

/** Everything that waits for an answer has had it. */
const settled = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

/** A promise to settle by hand. */
function later<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  storage = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); } });
  vi.stubGlobal('document', { documentElement: { dataset: {} } });
  vi.useRealTimers();
});

describe('opening the app', () => {
  it('starts with the first example, assembled and not loaded', async () => {
    const { app, engine } = await open();
    expect(app()).toMatchObject({ exampleId: EXAMPLES[0].id, source: EXAMPLES[0].source, assembledFor: EXAMPLES[0].source, loaded: null });
    expect(engine.load).not.toHaveBeenCalled();
  });

  it('brings back the draft with its breakpoints', async () => {
    const { app, engine } = await openWith(THREE, [2]);
    expect(app()).toMatchObject({ fileName: 'test.s', source: THREE, breakpoints: [2] });
    expect(engine.setBreakpoints).toHaveBeenLastCalledWith([0x00400004]);
  });

  it('ignores a draft it cannot read', async () => {
    const { app } = await open({ draft: '{"source": ' });
    expect(app().exampleId).toBe(EXAMPLES[0].id);
  });

  it('works in a browser that refuses storage', async () => {
    const refuse = () => { throw new Error('denied'); };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });
    const { app } = await open();
    app().setTheme('dark');
    expect(app()).toMatchObject({ theme: 'dark', source: EXAMPLES[0].source });
  });

  it('gives the simulator the saved configuration, and forgets one it refuses', async () => {
    const { engine } = await open({ config: { forwarding: false } });
    expect(engine.setConfig).toHaveBeenCalledWith({ forwarding: false });

    const second = await open({ config: { forwarding: 'maybe' }, ready: false });
    second.engine.setConfig.mockRejectedValueOnce(new second.EngineError('refused', 'forwarding must be true or false'));
    second.engine.status({ phase: 'ready', fresh: true });
    await settled();
    expect(storage.get(CONFIG)).toBe('');
    expect(second.app().notice).toBeNull();
  });
});

describe('editing', () => {
  it('saves the draft at once and assembles after a pause in typing', async () => {
    const { app, engine } = await openWith('first');
    engine.assemble.mockClear();
    vi.useFakeTimers();
    app().setSource('first\nsec');
    app().setSource(THREE);
    expect(JSON.parse(storage.get(DRAFT)!).source).toBe(THREE);
    expect(engine.assemble).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.assemble.mock.calls).toEqual([[THREE]]);
    expect(app().assembled?.machine_code).toHaveLength(3);
  });

  it('keeps the last good program beside the errors of a new text', async () => {
    const { app } = await openWith(THREE);
    const good = app().assembled;
    app().setSource('first\nbad');
    expect(await app().assemble()).toBeNull();
    expect(app()).toMatchObject({ assembled: good, assembledFor: THREE, problems: [{ line: 2 }] });
  });

  it('takes only the newest text when it changes during assembly', async () => {
    const { app, engine } = await openWith('first');
    const slow = later<AssembleResult>();
    engine.assemble.mockReturnValueOnce(slow.promise);
    app().setSource('bad');
    const answer = app().assemble();
    app().setSource(THREE);
    slow.resolve({ machine_code: [], errors: [{ line: 1, message: 'old' }], data_segment: '', address_map: {} });
    expect((await answer)?.machine_code).toHaveLength(3);
    expect(app()).toMatchObject({ assembledFor: THREE, problems: [] });
  });

  it('starts a new program without breakpoints', async () => {
    const { app } = await openWith(THREE, [2]);
    app().newFile();
    expect(app()).toMatchObject({ fileName: 'untitled.s', exampleId: null, breakpoints: [], loaded: null });
    expect(JSON.parse(storage.get(DRAFT)!)).toMatchObject({ fileName: 'untitled.s', breakpoints: [] });
  });

  it('opens an example loaded, with its breakpoints', async () => {
    const { app, engine } = await openWith(THREE);
    const example = EXAMPLES.find((e) => e.breakpoints.length > 0 && e.id !== EXAMPLES[0].id)!;
    app().openExample(example.id);
    await settled();
    expect(app()).toMatchObject({ source: example.source, loaded: { source: example.source }, breakpoints: example.breakpoints, sim: { state: 'loaded' } });
    expect(engine.setBreakpoints.mock.lastCall?.[0]).toHaveLength(example.breakpoints.length);
  });

  it('gives an example that is opened again a new list of breakpoints, which makes the editor draw the marks', async () => {
    const { app } = await openWith(THREE);
    const example = EXAMPLES.find((e) => e.breakpoints.length > 0)!;
    app().openExample(example.id);
    const { breakpoints } = app();
    app().setSource(`${example.source}\n# more`, [...breakpoints]);
    app().openExample(example.id);
    expect(app().breakpoints).toEqual(breakpoints);
    expect(app().breakpoints).not.toBe(breakpoints);
  });
});

describe('a program of the user that another one replaces', () => {
  const mine = { fileName: 'test.s', source: THREE, exampleId: null, breakpoints: [2] };
  const kept = () => JSON.parse(storage.get(REPLACED) || 'null');

  it('comes back with its name and breakpoints, after an example and after an empty program', async () => {
    const { app, isLive } = await openWith(THREE, [2]);
    for (const replace of [() => app().openExample(EXAMPLES[1].id), () => app().newFile()]) {
      replace();
      await settled();
      expect(app().replaced).toEqual(mine);
      expect(app().source).not.toBe(THREE);
      app().undoReplace();
      await settled();
      expect(app()).toMatchObject({ ...mine, replaced: null, assembledFor: THREE });
      expect(isLive(app())).toBe(false);
      expect(JSON.parse(storage.get(DRAFT)!)).toEqual(mine);
      expect(kept()).toBeNull();
    }
  });

  it('is kept while examples are only looked at, and gives way to a newer one', async () => {
    const { app } = await openWith(THREE, [2]);
    app().openExample(EXAMPLES[1].id);
    app().openExample(EXAMPLES[2].id);
    app().newFile();
    expect(app().replaced).toEqual(mine);
    app().openExample(EXAMPLES[1].id);
    app().setSource('first');
    app().openExample(EXAMPLES[2].id);
    expect(app().replaced).toMatchObject({ fileName: EXAMPLES[1].file, source: 'first', exampleId: EXAMPLES[1].id });
  });

  it('changes places with a program written since', async () => {
    const { app } = await openWith(THREE, [2]);
    app().newFile();
    app().setSource('first');
    app().undoReplace();
    expect(app()).toMatchObject({ ...mine, replaced: { fileName: 'untitled.s', source: 'first' } });
    app().undoReplace();
    expect(app()).toMatchObject({ source: 'first', replaced: mine });
  });

  it('is still there after the page is opened again, until it is let go', async () => {
    const first = await openWith(THREE, [2]);
    first.app().openExample(EXAMPLES[1].id);
    const second = await open();
    expect(second.app()).toMatchObject({ exampleId: EXAMPLES[1].id, replaced: mine });
    second.app().forgetReplaced();
    expect((await open()).app().replaced).toBeNull();
  });

  it('is kept when a link opens an example, and is no longer replaced without the link', async () => {
    const linked = await open({ draft: mine, search: `?example=${EXAMPLES[1].id}` });
    expect(linked.app()).toMatchObject({ exampleId: EXAMPLES[1].id, replaced: mine });
    expect((await open()).app()).toMatchObject({ ...mine, replaced: null });
  });

  it('is not an unchanged example, an empty program or nothing at all', async () => {
    const { app } = await open();
    app().openExample(EXAMPLES[1].id);
    app().newFile();
    app().openExample(EXAMPLES[2].id);
    app().setSource(' \n');
    app().newFile();
    expect(app().replaced).toBeNull();
  });

  it('does not stop the app when what was kept cannot be read', async () => {
    for (const damaged of ['{"source": ', '5', '{"fileName": "test.s"}', 'null']) {
      storage.set(REPLACED, damaged);
      expect((await open()).app()).toMatchObject({ replaced: null, exampleId: EXAMPLES[0].id });
    }
  });
});

describe('stepping', () => {
  it('loads the program first, and only once', async () => {
    const { app, engine } = await openWith(THREE);
    await app().step();
    await app().step();
    expect(engine.load).toHaveBeenCalledTimes(1);
    expect(app()).toMatchObject({ loaded: { source: THREE }, busy: false, sim: { steps: 2, state: 'paused' }, prev: { steps: 1 } });
  });

  it('loads again after an edit', async () => {
    const { app, engine } = await openWith(THREE);
    await app().step();
    app().setSource('first\nsecond');
    await app().step();
    expect(engine.load).toHaveBeenCalledTimes(2);
    expect(app()).toMatchObject({ loaded: { source: 'first\nsecond' }, sim: { steps: 1 } });
  });

  it('says so at the end of the program, and can go back', async () => {
    const { app, engine } = await openWith('only');
    await app().step();
    expect(app().sim?.state).toBe('finished');
    await app().step();
    expect(engine.step).toHaveBeenCalledTimes(1);
    expect(app()).toMatchObject({ busy: false, notice: { kind: 'info', text: expect.stringContaining('has ended') } });
    await app().stepBack();
    expect(app()).toMatchObject({ sim: { steps: 0, state: 'paused' }, notice: null });
  });

  it('points at the errors instead of running', async () => {
    const { app, engine } = await openWith('bad\nbad');
    await app().step();
    expect(engine.load).not.toHaveBeenCalled();
    expect(app()).toMatchObject({ busy: false, notice: { kind: 'error', text: 'Fix the 2 errors in the editor before running.' } });
  });

  it('shows the console instead when the program waits for input', async () => {
    const { app, engine } = await openWith(THREE);
    await app().step();
    engine.report({ state: 'input_wait', input_kind: 'int' });
    expect(app().inspector).toBe('console');
    app().setInspector('stack');
    await app().step();
    expect(engine.step).toHaveBeenCalledTimes(1);
    expect(app()).toMatchObject({ busy: false, inspector: 'console' });
    await app().provideInput('5');
    expect(engine.input).toHaveBeenCalledWith('5');
    expect(app().sim).toMatchObject({ steps: 2, state: 'paused' });
  });

  it('does one thing at a time', async () => {
    const { app, engine } = await openWith(THREE);
    await Promise.all([app().step(), app().step(), app().run()]);
    expect(engine.step).toHaveBeenCalledTimes(1);
    expect(engine.run).not.toHaveBeenCalled();
  });

  it('does nothing during a run, or back without a program', async () => {
    const { app, engine } = await openWith(THREE);
    await app().stepBack();
    await app().run();
    await app().step();
    await app().stepBack();
    expect(engine.step).not.toHaveBeenCalled();
    expect(engine.stepBack).not.toHaveBeenCalled();
    expect(app()).toMatchObject({ busy: false, notice: null, sim: { state: 'running' } });
  });

  it('takes a state without an instruction set for MIPS32, and none of one it does not know', async () => {
    const { app, engine } = await openWith(THREE);
    await app().step();
    expect(app()).toMatchObject({ isa: 'mips32', sim: { steps: 1 }, notice: null });
    engine.step.mockResolvedValueOnce(machine({ isa: 'z80', state: 'paused', steps: 2 }));
    await app().step();
    expect(app()).toMatchObject({ isa: 'mips32', busy: false, sim: { steps: 1 }, notice: { kind: 'error', text: 'This page does not know the instruction set "z80".' } });
  });

  it('shows why the simulator refused', async () => {
    const { app, engine, EngineError } = await openWith(THREE);
    engine.step.mockRejectedValueOnce(new EngineError('refused', 'Not now'));
    await app().step();
    expect(app()).toMatchObject({ busy: false, notice: { kind: 'error', text: 'Not now' } });
  });
});

describe('stepping automatically', () => {
  const LOOP = Array.from({ length: 12 }, (_, i) => `line${i}`).join('\n');
  /** The app after the first of its automatic steps, on a clock that the test moves. */
  async function stepping(source = LOOP, breakpoints: number[] = [], speed = 1) {
    const all = await openWith(source, breakpoints);
    vi.useFakeTimers();
    all.app().setSpeed(speed);
    void all.app().autoStep();
    await vi.advanceTimersByTimeAsync(0);
    return { ...all, steps: () => all.app().sim?.steps, pass: (ms: number) => vi.advanceTimersByTimeAsync(ms) };
  }

  it('steps at once and then at the chosen speed, to the end of the program', async () => {
    const { app, engine, steps, pass } = await stepping(THREE, [], 2);
    expect(app()).toMatchObject({ stepping: true, busy: false });
    expect(steps()).toBe(1);
    await pass(490);
    expect(steps()).toBe(1);
    await pass(20);
    expect(steps()).toBe(2);
    expect(app().prev?.steps).toBe(1); // what changed is what this one step changed
    await pass(5000);
    expect(app()).toMatchObject({ stepping: false, sim: { state: 'finished', steps: 3 } });
    expect(engine.step).toHaveBeenCalledTimes(3);
    expect(engine.run).not.toHaveBeenCalled();
  });

  it('takes the time of a slow step off the wait after it, and never asks for two at once', async () => {
    const { engine, steps, pass } = await stepping(LOOP, [], 2);
    const answers: (() => void)[] = [], step = engine.step.getMockImplementation()!;
    engine.step.mockImplementation((n) => new Promise((done) => { answers.push(() => done(step(n))); }));
    await pass(500);
    expect(answers).toHaveLength(1);
    await pass(400);
    answers[0]();
    await pass(90);
    expect(answers).toHaveLength(1);
    await pass(20);
    expect(answers).toHaveLength(2);
    await pass(3000);
    expect(answers).toHaveLength(2);
    expect(steps()).toBe(2);
  });

  it('takes another speed during a wait, and remembers it', async () => {
    const { app, steps, pass } = await stepping(LOOP, [], 0.5);
    await pass(300);
    app().setSpeed(10);
    await pass(100);
    expect(steps()).toBe(2);
    await pass(200);
    expect(steps()).toBe(4);
    app().pause();
    vi.useRealTimers();
    expect((await open()).app().speed).toBe(10);
    storage.set('mips-studio.speed.v1', '1000');
    expect((await open()).app().speed).toBe(1);
  });

  it('stops before a line with a breakpoint, and goes on from there', async () => {
    const { app, steps, pass } = await stepping(LOOP, [4]);
    await pass(9000);
    expect(app()).toMatchObject({ stepping: false, sim: { state: 'paused', steps: 3 } });
    void app().autoStep();
    await pass(1000);
    expect(app().stepping).toBe(true);
    expect(steps()).toBe(5);
  });

  it('stops when paused, where the step at that moment ends', async () => {
    const { app, engine, steps, pass } = await stepping();
    const answer = later<ReturnType<typeof machine>>();
    engine.step.mockReturnValueOnce(answer.promise);
    await pass(1000);
    void app().pause();
    expect(app()).toMatchObject({ stepping: false, busy: true });
    await app().step(); // too early: the state is not here yet
    await app().run();
    await app().autoStep();
    answer.resolve(machine({ state: 'paused', steps: 2 }));
    await pass(5000);
    expect(steps()).toBe(2);
    expect(app()).toMatchObject({ stepping: false, busy: false });
    expect(engine.step).toHaveBeenCalledTimes(2);
    expect(engine.run).not.toHaveBeenCalled();
    expect(engine.pause).not.toHaveBeenCalled();
  });

  it('is one walk, also when it is stopped and started again during a wait', async () => {
    const { app, engine, pass } = await stepping();
    await app().autoStep();
    expect(engine.step).toHaveBeenCalledTimes(1);
    await app().pause();
    void app().autoStep();
    await pass(2500);
    expect(engine.step).toHaveBeenCalledTimes(4);
  });

  it('leaves no room for a step by hand, but Run takes over', async () => {
    const { app, engine, pass } = await stepping();
    await app().step();
    await app().stepBack();
    expect(engine.step).toHaveBeenCalledTimes(1);
    expect(engine.stepBack).not.toHaveBeenCalled();
    await app().run();
    await pass(3000);
    expect(app()).toMatchObject({ stepping: false, sim: { state: 'running' } });
    expect(engine.step).toHaveBeenCalledTimes(1);
  });

  it('waits for input with the program and goes on after it', async () => {
    const { app, engine, pass } = await stepping();
    engine.step.mockImplementationOnce(async () => engine.current = { ...engine.current, state: 'input_wait' });
    await pass(4000);
    expect(app()).toMatchObject({ stepping: true, inspector: 'console', sim: { state: 'input_wait' } });
    expect(engine.step).toHaveBeenCalledTimes(2);
    await app().provideInput('5');
    await pass(1000);
    expect(engine.step).toHaveBeenCalledTimes(3);
  });

  it('stops where the input leads to: at a breakpoint or an error', async () => {
    for (const [after, notice] of [[{ state: 'paused', pc: 0x00400008 }, null], [{ state: 'error', error: 'Address error' }, 'Address error']] as const) {
      const { app, engine, pass } = await stepping(LOOP, [3]);
      engine.step.mockImplementationOnce(async () => engine.current = { ...engine.current, state: 'input_wait' });
      await pass(1000);
      engine.input.mockImplementationOnce(async () => engine.current = { ...engine.current, ...after });
      await app().provideInput('5');
      expect(app().stepping).toBe(false);
      await pass(3000);
      expect(engine.step).toHaveBeenCalledTimes(2);
      expect(app().notice?.text ?? null).toBe(notice);
      vi.useRealTimers();
      storage.clear();
    }
  });

  it('does not begin with a program that is edited, replaced or reset while it is loaded', async () => {
    for (const change of ['setSource', 'newFile', 'reset'] as const) {
      const { app, engine } = await openWith(LOOP);
      const answer = later<ReturnType<typeof machine>>();
      engine.load.mockReturnValueOnce(answer.promise);
      const start = app().autoStep();
      await settled();
      expect(engine.load).toHaveBeenCalledTimes(1);
      if (change === 'setSource') app().setSource('other'); else void app()[change]();
      answer.resolve(machine({ state: 'loaded' }));
      await start;
      expect(app(), change).toMatchObject({ stepping: false, busy: false });
      expect(engine.step).not.toHaveBeenCalled();
      storage.clear();
    }
  });

  it('starts over when the program has ended', async () => {
    const { app, engine, steps, pass } = await stepping(THREE);
    await pass(5000);
    void app().autoStep();
    await pass(0);
    expect(engine.load).toHaveBeenCalledTimes(2);
    expect(steps()).toBe(1);
  });

  it('ends with an edit, another program, a reset, an error or the simulator', async () => {
    const ends: ((all: Awaited<ReturnType<typeof stepping>>) => unknown)[] = [
      ({ app }) => app().setSource('other'),
      ({ app }) => app().openExample(EXAMPLES[1].id),
      ({ app }) => app().newFile(),
      ({ app }) => app().reset(),
      ({ engine }) => engine.step.mockImplementationOnce(async () => machine({ state: 'error', error: 'Address error' })),
      ({ engine, EngineError }) => engine.step.mockRejectedValueOnce(new EngineError('unreachable', 'no answer')),
      ({ engine }) => engine.status({ phase: 'failed', message: 'It stopped.' }),
    ];
    for (const end of ends) {
      const all = await stepping();
      end(all);
      await all.pass(1000);
      expect(all.app().stepping, String(end)).toBe(false);
      const { length } = all.engine.step.mock.calls;
      await all.pass(3000);
      expect(all.engine.step.mock.calls.length, String(end)).toBe(length);
      vi.useRealTimers();
      storage.clear();
    }
  });

  it('does not start with errors in the program', async () => {
    const { app, engine } = await stepping('bad');
    expect(app().stepping).toBe(false);
    expect(app().notice?.text).toContain('Fix the error');
    expect(engine.step).not.toHaveBeenCalled();
  });
});

describe('running', () => {
  it('runs until the simulator reports how it stopped', async () => {
    const { app, engine } = await openWith(THREE, [2]);
    await app().run();
    expect(engine.setBreakpoints).toHaveBeenLastCalledWith([0x00400004]);
    expect(app()).toMatchObject({ busy: false, sim: { state: 'running' } });
    engine.report({ state: 'paused', steps: 1 });
    expect(app()).toMatchObject({ sim: { state: 'paused', steps: 1 }, notice: null });
  });

  it('starts over when the program has ended', async () => {
    const { app, engine } = await openWith('only');
    await app().step();
    await app().run();
    expect(engine.load).toHaveBeenCalledTimes(2);
    expect(app().sim).toMatchObject({ state: 'running', steps: 0 });
  });

  it('gives the program the same random numbers again if asked to, until another program is opened', async () => {
    const { app, engine } = await openWith('only');
    await app().run();
    expect(engine.load).toHaveBeenLastCalledWith(expect.anything(), null);
    engine.report({ state: 'finished', random_seed: 1234 });
    app().setSeed(1234);
    await app().run();
    expect(engine.load).toHaveBeenLastCalledWith(expect.anything(), 1234);
    app().setSource('other\nprogram');
    await app().reset();
    expect(engine.load).toHaveBeenLastCalledWith(expect.anything(), 1234); // still the same program, edited
    app().setSeed(null); // it is loaded, but has not begun
    await app().step();
    expect(engine.load).toHaveBeenLastCalledWith(expect.anything(), null);
    const loads = engine.load.mock.calls.length;
    app().setSeed(7);
    await app().step();
    expect(engine.load).toHaveBeenCalledTimes(loads); // begun, so the seed waits for the next run
    app().openExample(EXAMPLES[1].id);
    expect(app().seed).toBeNull();
  });

  it('is not running if the run could not start', async () => {
    const { app, engine, EngineError } = await openWith(THREE);
    engine.run.mockRejectedValueOnce(new EngineError('unreachable', 'No answer'));
    await app().run();
    expect(app()).toMatchObject({ busy: false, sim: { state: 'loaded' }, notice: { text: 'No answer', offline: true } });
  });

  it('shows what stopped it: an error, or a message with a pause', async () => {
    const { app, engine } = await openWith(THREE);
    await app().run();
    engine.report({ state: 'paused', error: 'Paused after 1,000,000 instructions.' });
    expect(app().notice).toEqual({ kind: 'info', text: 'Paused after 1,000,000 instructions.' });
    app().dismissNotice();
    engine.report({ state: 'paused' }); // the same message does not come back
    expect(app().notice).toBeNull();
    engine.report({ state: 'error', error: 'Address error' });
    expect(app().notice).toEqual({ kind: 'error', text: 'Address error' });
  });

  it('marks new output as unread until the console is open', async () => {
    const { app, engine } = await openWith(THREE);
    await app().run();
    engine.report({ output: 'Hello' });
    expect(app().consoleUnread).toBe(true);
    app().setInspector('console');
    expect(app().consoleUnread).toBe(false);
    engine.report({ output: 'Hello, Ada' });
    expect(app().consoleUnread).toBe(false);
    app().setInspector('registers');
    engine.report({ output: 'Ada!', output_dropped: 7 }); // the console dropped its oldest text
    expect(app().consoleUnread).toBe(true);
  });

  it('says why the simulator could not load a program', async () => {
    const { app, engine, EngineError } = await openWith(THREE);
    engine.load.mockRejectedValueOnce(new EngineError('refused', 'The data does not fit'));
    await app().run();
    expect(engine.run).not.toHaveBeenCalled();
    expect(app()).toMatchObject({ busy: false, loaded: null, notice: { kind: 'error', text: 'The data does not fit' } });
  });
});

describe('changing the program during a run', () => {
  it('ends the run, whose program is gone from the editor', async () => {
    const { app, engine, isLive } = await openWith(THREE);
    await app().run();
    engine.report({ steps: 1 });
    expect(isLive(app())).toBe(true);
    app().setSource(`${THREE} #`);
    await settled();
    expect(engine.pause).toHaveBeenCalledTimes(1);
    expect(isLive(app())).toBe(false);
    app().setSource(THREE); // undone: the machine is where the edit stopped it
    expect(isLive(app())).toBe(true);
    expect(app().sim).toMatchObject({ state: 'paused', steps: 1 });
  });

  it('leaves the machine the program it ran, with its lines', async () => {
    const { app, engine, isLive, lineForAddress, shownProgram } = await openWith(THREE);
    await app().step();
    const second = engine.current.pc;
    const at = ({ source, result }: { source: string; result: AssembleResult | null }) => source.split('\n')[lineForAddress(result, second)! - 1];
    app().setSource(`new\n${THREE}`);
    await app().assemble();
    expect(at(app().loaded!)).toBe('second');
    expect(at(shownProgram(app()))).toBe('first'); // what is there in the new text
    app().setSource(THREE); // undone, and not assembled again yet
    expect(isLive(app())).toBe(true);
    expect(at(shownProgram(app()))).toBe('second');
    app().newFile();
    expect(at(app().loaded!)).toBe('second');
    expect(isLive(app())).toBe(false);
  });

  it('shows the lines of the last text without errors', async () => {
    const { app, shownProgram } = await openWith(THREE);
    app().setSource(`bad\n${THREE}`);
    await app().assemble();
    expect(shownProgram(app())).toEqual({ source: THREE, result: app().assembled });
  });

  it('does not take the same text, opened again, for the program that ran', async () => {
    const { app, engine, isLive } = await open();
    await app().step();
    engine.load.mockReturnValueOnce(new Promise(() => {})); // it is not loaded yet
    app().openExample(EXAMPLES[0].id);
    await settled();
    expect(app().loaded?.source).toBe(app().source);
    expect(isLive(app())).toBe(false);
  });

  it('runs and steps nothing if it happens while the program is loaded', async () => {
    const changes = [
      (app: () => { setSource: (text: string) => void }) => app().setSource('other'),
      (app: () => { newFile: () => void }) => app().newFile(),
      (app: () => { openExample: (id: string) => void }) => app().openExample(EXAMPLES[1].id),
    ];
    for (const command of ['run', 'step'] as const) for (const ended of [false, true]) for (const change of changes) {
      if (command === 'step' && ended) continue; // it only says that the program has ended
      const { app, engine } = await openWith('only');
      if (ended) await app().step();
      engine.step.mockClear();
      const answer = later<ReturnType<typeof machine>>();
      engine.load.mockReturnValueOnce(answer.promise);
      const start = app()[command]();
      await settled();
      change(app);
      answer.resolve(machine({ state: 'loaded' }));
      await start;
      await settled();
      const which = `${command}, ${ended ? 'ended' : 'new'}, ${change}`;
      expect(engine.run, which).not.toHaveBeenCalled();
      expect(engine.step, which).not.toHaveBeenCalled();
      expect(app(), which).toMatchObject({ busy: false });
      expect(app().sim?.state, which).not.toBe('running');
      storage.clear();
    }
  });

  it('runs nothing if another program is opened while this one is assembled', async () => {
    for (const ended of [false, true]) {
      const { app, engine } = await openWith('only');
      if (ended) await app().step();
      app().setSource(THREE);
      if (ended) {
        await app().assemble();
        app().setSource('only'); // undone: it is the program that ended, and has to be assembled again
      }
      engine.load.mockClear();
      const slow = later<AssembleResult>();
      engine.assemble.mockReturnValueOnce(slow.promise);
      const start = app().run();
      await settled();
      app().newFile();
      slow.resolve({ machine_code: [], errors: [], data_segment: '', address_map: {} });
      await start;
      expect(engine.load, `ended: ${ended}`).not.toHaveBeenCalled();
      expect(engine.run, `ended: ${ended}`).not.toHaveBeenCalled();
      expect(app()).toMatchObject({ busy: false, notice: null });
      storage.clear();
    }
  });

  it('ends it for a new program too', async () => {
    const { app, engine } = await openWith(THREE);
    await app().run();
    app().newFile();
    await settled();
    expect(engine.pause).toHaveBeenCalledTimes(1);
  });

  it('leaves a stopped program alone', async () => {
    const { app, engine } = await openWith(THREE);
    await app().step();
    app().setSource('first');
    await settled();
    expect(engine.pause).not.toHaveBeenCalled();
  });
});

describe('breakpoints', () => {
  it('stop at the first instruction of their line', async () => {
    const { app, engine } = await openWith('first\nla two words\nthird');
    app().toggleBreakpoint(3);
    app().toggleBreakpoint(2);
    await settled();
    expect(app().breakpoints).toEqual([2, 3]);
    expect(engine.setBreakpoints).toHaveBeenLastCalledWith([0x00400004, 0x0040000c]);
    app().toggleBreakpoint(3);
    await settled();
    expect(engine.setBreakpoints).toHaveBeenLastCalledWith([0x00400004]);
    expect(JSON.parse(storage.get(DRAFT)!).breakpoints).toEqual([2]);
  });

  it('move with their lines, and stop there', async () => {
    const { app, engine } = await openWith(THREE, [2]);
    app().setSource(`\n${THREE}`, [3]);
    expect(app().breakpoints).toEqual([3]);
    expect(JSON.parse(storage.get(DRAFT)!).breakpoints).toEqual([3]);
    await app().run();
    expect(engine.setBreakpoints).toHaveBeenLastCalledWith([0x00400004]);
  });

  it('on a line without an instruction stop nothing', async () => {
    const { app, engine } = await openWith('first\n\nthird');
    app().toggleBreakpoint(2);
    await settled();
    expect(engine.setBreakpoints).toHaveBeenLastCalledWith([]);
  });
});

describe('the configuration', () => {
  it('is saved as the simulator took it, with its message shown', async () => {
    const { app, engine } = await openWith(THREE);
    engine.setConfig.mockResolvedValueOnce({ ...machine({ config: { forwarding: false } as never }), message: 'Timed from here on.' });
    await app().setConfig({ forwarding: false });
    expect(JSON.parse(storage.get(CONFIG)!)).toEqual({ forwarding: false });
    expect(app()).toMatchObject({ applying: false, notice: { kind: 'info', text: 'Timed from here on.' }, sim: { config: { forwarding: false } } });
    expect(app().sim).not.toHaveProperty('message');
  });

  it('goes to the simulator as the part that changed, and is saved whole', async () => {
    const { app, engine } = await openWith(THREE);
    const l1d = { size: 4096, block: 16, assoc: 2, write_policy: 'write-back', replacement: 'lru', miss_penalty: 20 };
    engine.setConfig.mockResolvedValueOnce(machine({ config: { l1d } as never }));
    await app().setConfig({ l1d: { miss_penalty: 20 } });
    expect(engine.setConfig).toHaveBeenLastCalledWith({ l1d: { miss_penalty: 20 } });
    expect(JSON.parse(storage.get(CONFIG)!)).toEqual({ l1d });
  });

  it('stays as it was when the simulator refuses a value', async () => {
    const { app, engine, EngineError } = await openWith(THREE);
    engine.current = machine({ config: { ex_cycles: { multiply: 4, divide: 10 } } as never });
    await app().setConfig({});
    engine.setConfig.mockRejectedValueOnce(new EngineError('refused', 'between 1 and 100'));
    await app().setConfig({ ex_cycles: { multiply: 0 } });
    expect(app()).toMatchObject({ notice: { kind: 'error', text: 'between 1 and 100' }, sim: { config: { ex_cycles: { multiply: 4, divide: 10 } } } });
    expect(JSON.parse(storage.get(CONFIG)!)).toEqual({ ex_cycles: { multiply: 4, divide: 10 } });
  });

  it('says that it is being applied only when that takes long', async () => {
    const { app, engine } = await openWith(THREE);
    vi.useFakeTimers();
    const slow = later<ReturnType<typeof machine>>();
    engine.setConfig.mockReturnValueOnce(slow.promise);
    const done = app().setConfig({ predictor: '2bit' });
    await vi.advanceTimersByTimeAsync(200);
    expect(app().applying).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(app().applying).toBe(true);
    slow.resolve(machine());
    await done;
    expect(app().applying).toBe(false);
    await app().setConfig({ predictor: '1bit' }); // a quick one
    await vi.advanceTimersByTimeAsync(1000);
    expect(app().applying).toBe(false);
  });
});

describe('when the simulator goes away', () => {
  it('drops the machine if the simulator stopped, and loads again afterwards', async () => {
    const { app, engine } = await openWith(THREE, [2]);
    await app().step();
    engine.status({ phase: 'failed', message: 'The simulator stopped.' });
    expect(app()).toMatchObject({ sim: null, loaded: null, engineStatus: { phase: 'failed' } });
    app().restartEngine();
    expect(engine.restart).toHaveBeenCalled();
    engine.current = machine();
    engine.setBreakpoints.mockClear();
    engine.status({ phase: 'ready', fresh: true });
    await settled();
    expect(engine.setBreakpoints).toHaveBeenLastCalledWith([0x00400004]);
    await app().step();
    expect(engine.load).toHaveBeenCalledTimes(2);
    expect(app().sim?.steps).toBe(1);
  });

  it('keeps the machine while a server is out of reach, and takes the notice away when it is back', async () => {
    const { app, engine } = await openWith(THREE);
    await app().step();
    engine.status({ phase: 'offline', message: 'Cannot reach the simulator' });
    expect(app()).toMatchObject({ sim: { steps: 1 }, notice: { offline: true } });
    engine.status({ phase: 'ready', fresh: false });
    await settled();
    expect(app()).toMatchObject({ sim: { steps: 1 }, loaded: { source: THREE }, notice: null });
  });

  it('does not assemble the text again that it was stopped on, until asked', async () => {
    const { app, engine, EngineError, isStuckOn } = await openWith('first');
    const stopped = Object.assign(new EngineError('stopped', 'Stopped'), { begun: true });
    engine.assemble.mockRejectedValueOnce(stopped);
    app().setSource(THREE);
    await app().assemble();
    expect(app().notice).toBeNull(); // the status of the engine says that it stopped
    engine.assemble.mockClear();
    engine.status({ phase: 'ready', fresh: true });
    await settled();
    expect(engine.assemble).not.toHaveBeenCalled();
    expect(app().notice).toMatchObject({ kind: 'info', text: expect.stringContaining('has not tried again') });
    expect(isStuckOn(THREE)).toBe(true); // so Convert leaves it alone too
    expect(isStuckOn('first')).toBe(false);
    await app().run();
    expect(engine.assemble).toHaveBeenCalledWith(THREE);
    expect(app().sim?.state).toBe('running');
    expect(isStuckOn(THREE)).toBe(false);
  });
});

describe('links', () => {
  const example = EXAMPLES[1];

  it('open an example at a step, on a tab', async () => {
    const { app, engine } = await open({ search: `?example=${example.id}&step=5&tab=stack` });
    expect(engine.step).toHaveBeenCalledWith(5);
    expect(app()).toMatchObject({ exampleId: example.id, loaded: { source: example.source }, inspector: 'stack', sim: { steps: 5 } });
  });

  it('answer the program\'s questions on the way', async () => {
    const { app, engine } = await open({ ready: false });
    engine.step.mockImplementationOnce(async () => engine.current = { ...engine.current, steps: 2, state: 'input_wait' });
    await app().openLink(new URLSearchParams(`example=${example.id}&step=6&input=41`));
    expect(engine.input).toHaveBeenCalledWith('41');
    expect(app().sim).toMatchObject({ steps: 6, state: 'paused' });
  });

  it('stop at a question without an answer, with the console open', async () => {
    const { app, engine } = await open({ ready: false });
    engine.step.mockImplementationOnce(async () => engine.current = { ...engine.current, steps: 2, state: 'input_wait' });
    await app().openLink(new URLSearchParams(`example=${example.id}&step=6&tab=stack`));
    expect(app()).toMatchObject({ inspector: 'console', sim: { steps: 2, state: 'input_wait' } });
  });

  it('keep the run controls waiting until the program is in place', async () => {
    const { app, engine } = await open({ ready: false });
    const slow = later<ReturnType<typeof machine>>();
    engine.step.mockReturnValueOnce(slow.promise);
    const done = app().openLink(new URLSearchParams(`example=${example.id}&step=6`));
    await settled();
    expect(app().busy).toBe(true);
    await app().step();
    expect(engine.step).toHaveBeenCalledTimes(1);
    slow.resolve({ ...engine.current, steps: 6, state: 'paused' });
    await done;
    expect(app()).toMatchObject({ busy: false, sim: { steps: 6 } });
  });

  it('give way to another program', async () => {
    const { app, engine } = await open({ ready: false });
    const slow = later<ReturnType<typeof machine>>();
    engine.step.mockReturnValueOnce(slow.promise);
    const done = app().openLink(new URLSearchParams(`example=${example.id}&step=6&tab=stack`));
    await settled();
    app().openExample(EXAMPLES[2].id);
    await settled();
    slow.resolve({ ...engine.current, steps: 6, state: 'paused' });
    await done;
    expect(app()).toMatchObject({ busy: false, inspector: 'registers', loaded: { source: EXAMPLES[2].source }, sim: { steps: 0, state: 'loaded' } });
  });

  it('opens the tab it names, also one that only this instruction set has', async () => {
    for (const tab of ['registers', 'stack', 'memory', 'console', 'fpu', 'cp0']) { // ids that are in links
      const { app, TABS } = await open({ search: `?example=${example.id}&tab=${tab}` });
      expect(app().inspector).toBe(tab);
      const ids = [...TABS, ...isaOf(app().isa).panels].map((t) => t.id);
      expect(ids.filter((id) => id === tab)).toHaveLength(1);
    }
  });

  it('go no further than 5,000 steps, and ignore steps, tabs and examples that make no sense', async () => {
    const far = await open({ search: `?example=${example.id}&step=9999999` });
    expect(far.engine.step.mock.calls[0]).toEqual([5000]);
    const odd = await open({ search: `?example=${example.id}&step=soon&tab=secrets` });
    expect(odd.engine.step).not.toHaveBeenCalled();
    expect(odd.app()).toMatchObject({ inspector: 'registers', sim: { state: 'loaded' } });
    const unknown = await open({ search: '?example=nothing' });
    expect(unknown.app()).toMatchObject({ exampleId: EXAMPLES[0].id, loaded: null });
  });
});

describe('what the last step changed', () => {
  it('is what the simulator says, with the old values', async () => {
    const { changedRegisters } = await open();
    const sim = machine({ last_change: { registers: [8, 9], old_registers: { 8: 3 } } });
    const before = machine({ registers: Array.from({ length: 32 }, (_, n) => n) });
    expect([...changedRegisters(sim, before)]).toEqual([[8, 3], [9, 9]]);
  });

  it('is the difference of two states if the simulator does not say', async () => {
    const { changedRegisters } = await open();
    const before = machine(), after = machine({ registers: before.registers.map((v, n) => (n === 4 ? 7 : v)) });
    expect([...changedRegisters(after, before)]).toEqual([[4, 0]]);
    expect(changedRegisters(after, null).size).toBe(0);
    expect(changedRegisters(null, null).size).toBe(0);
  });
});

describe('another program in the editor than in the machine', () => {
  const LINK = new URLSearchParams(`example=${EXAMPLES[2].id}&step=3`);
  type App = Awaited<ReturnType<typeof openWith>>;
  const commands: Record<string, (a: ReturnType<App['app']>) => Promise<void>> = {
    run: (a) => a.run(), step: (a) => a.step(), stepBack: (a) => a.stepBack(), autoStep: (a) => a.autoStep(),
    reset: (a) => a.reset(), pause: (a) => a.pause(), input: (a) => a.provideInput('1'), link: (a) => a.openLink(LINK),
  };
  const starts: Record<string, (t: App) => Promise<void>> = {
    new: async () => {},
    paused: async ({ app }) => { await app().step(); },
    running: async ({ app }) => { await app().run(); },
    waiting: async ({ app, engine }) => { await app().step(); engine.report({ state: 'input_wait' }); },
    finished: async ({ app, engine }) => { await app().step(); engine.report({ state: 'finished' }); },
    edited: async ({ app }) => { await app().step(); app().setSource(`${THREE} #`); },
    away: async ({ app }) => { await app().step(); app().newFile(); app().setSource('mine\nown'); await settled(); },
  };
  const changes: Record<string, (a: ReturnType<App['app']>) => void> = {
    edit: (a) => a.setSource('other\ntext'), new: (a) => a.newFile(), example: (a) => a.openExample(EXAMPLES[1].id), link: (a) => void a.openLink(LINK),
  };

  /** Answers one request after the other, as the simulator does, and calls `then` when an answer is on its way. */
  const inTurn = (engine: FakeEngine, asked: (name: string) => void, then: () => void) => {
    let queue: Promise<unknown> = Promise.resolve();
    for (const name of ['assemble', 'load', 'step', 'stepBack', 'run', 'pause', 'reset', 'input', 'setBreakpoints'] as const) {
      const real = engine[name].getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
      (engine[name] as ReturnType<typeof vi.fn>).mockImplementation((...args: unknown[]) => {
        asked(name);
        const answer = queue.then(() => real(...args)).then((r) => { then(); return r; });
        queue = answer.catch(() => {});
        return answer;
      });
    }
  };

  for (const command of Object.keys(commands)) for (const start of Object.keys(starts)) it(`is never what ${command} moves (${start})`, async () => {
    for (const change of Object.keys(changes)) for (let at = 1, reached = true; reached; at++) {
      storage.clear();
      vi.useFakeTimers(); // before the first edit, whose timer would otherwise go off in another test
      const t = await openWith(THREE), { app, engine, isLive } = t;
      await starts[start](t);
      await settled();
      const which = `${change} at answer ${at}`;
      let answers = 0;
      const wrong: string[] = []; // not thrown where the store would catch it
      inTurn(engine, (name) => {
        if (['run', 'step', 'stepBack', 'input'].includes(name) && !isLive(app())) wrong.push(name);
      }, () => { if (++answers === at) changes[change](app()); });
      const done = commands[command](app());
      await vi.advanceTimersByTimeAsync(6000);
      reached = answers >= at;
      if (!reached && app().stepping) void app().pause(); // it waits for input
      await vi.advanceTimersByTimeAsync(200);
      await done;
      expect(wrong, which).toEqual([]);
      const { loaded } = app();
      if (loaded) expect(loaded.result, which).toEqual(await new FakeEngine().assemble(loaded.source));
      expect(app(), which).toMatchObject({ busy: false });
      if (reached) {
        // An edit before the program is loaded counts for what is loaded
        expect(!isLive(app()) && (app().stepping || app().sim?.state === 'running'), which).toBe(false);
        if (app().stepping) void app().pause();
        await vi.advanceTimersByTimeAsync(200);
        // Nothing is left behind that keeps the program in the editor from running
        const shown = app().source;
        void app().run();
        await vi.advanceTimersByTimeAsync(100);
        if (shown.trim()) expect(app(), which).toMatchObject({ loaded: { source: shown }, sim: { state: 'running' } });
      }
      vi.useRealTimers();
    }
  });

  const info = (text: string) => ({ notice: { kind: 'info', text } });

  it('keeps its run until this program is run, and is then named as given up', async () => {
    const { app, engine, otherRun } = await openWith(THREE);
    await app().step();
    engine.report({ output: 'one' });
    engine.load.mockClear();
    app().openExample(EXAMPLES[1].id);
    await settled();
    expect(engine.load).not.toHaveBeenCalled();
    expect(otherRun(app())).toBe('The machine still holds test.s, paused at step 1.');
    expect(app().sim).toMatchObject({ output: 'one' });
    await app().step();
    expect(app()).toMatchObject({ loaded: { name: EXAMPLES[1].file }, ...info(`The machine now holds ${EXAMPLES[1].file}. test.s was paused at step 1.`) });
    expect(otherRun(app())).toBeNull();
    await app().step();
    expect(app().notice).toBeNull();
  });

  it('is named with where it has come to, unless its run has not begun', async () => {
    const { app, engine, otherRun } = await openWith(THREE);
    await app().reset();
    app().newFile();
    expect(otherRun(app())).toBeNull();
    for (const [state, text] of [['input_wait', 'waiting for input at step 2'], ['finished', 'which has finished'], ['error', 'which stopped with an error']] as const) {
      engine.report({ state, steps: 2 });
      expect(otherRun(app())).toBe(`The machine still holds test.s, ${text}.`);
    }
  });

  it('is not said to be given up after its end or an edit', async () => {
    const { app } = await openWith('only');
    await app().step();
    app().newFile();
    app().setSource('mine');
    await app().step();
    expect(app()).toMatchObject({ loaded: { source: 'mine' }, notice: null });
    app().setSource(THREE);
    await app().step();
    app().setSource(`${THREE} #`);
    await app().step();
    expect(app().notice).toBeNull();
  });

  it('loads an example at once after a run of the same text, or one that has not begun', async () => {
    const { app, engine, isLive } = await open();
    await app().step();
    app().openExample(EXAMPLES[0].id);
    await settled();
    expect(isLive(app())).toBe(true);
    app().openExample(EXAMPLES[1].id);
    await settled();
    expect(isLive(app())).toBe(true);
    expect(engine.load).toHaveBeenCalledTimes(3);
  });

  it('runs an example that is run as soon as it is opened', async () => {
    const { app, engine, isLive } = await open();
    const slow = later<AssembleResult>(), { assembled } = app();
    engine.assemble.mockReturnValueOnce(slow.promise);
    app().openExample(EXAMPLES[0].id); // the lines are known already, so Run does not wait for them
    const loads = later<ReturnType<typeof machine>>();
    engine.load.mockReturnValueOnce(loads.promise);
    const run = app().run();
    slow.resolve(assembled!);
    await settled();
    loads.resolve(machine({ state: 'loaded' }));
    await run;
    await settled();
    expect(isLive(app())).toBe(true);
    expect(app().sim?.state).toBe('running');
    expect(engine.load).toHaveBeenCalledTimes(1);
  });

  it('stays where it is when a program with errors is reset', async () => {
    const { app, engine } = await openWith(THREE);
    await app().step();
    app().newFile();
    app().setSource('bad');
    await app().reset();
    expect(engine.reset).not.toHaveBeenCalled();
    expect(app()).toMatchObject({ loaded: { source: THREE }, sim: { steps: 1 } });
  });

  it('does not show its lines beside a program that has errors or was not assembled', async () => {
    const { app, engine, EngineError, shownProgram } = await openWith(THREE);
    app().newFile();
    app().setSource('bad');
    await app().assemble();
    expect(shownProgram(app()).result).toBeNull();
    app().setSource(THREE);
    await app().assemble();
    engine.assemble.mockRejectedValueOnce(new EngineError('stopped', 'The simulator was stopped.'));
    app().newFile();
    await app().assemble();
    expect(shownProgram(app()).result).toBeNull();
  });

  it('keeps its breakpoints, and those of this program wait until it is loaded', async () => {
    const { app, engine } = await openWith(THREE, [1]);
    await app().step();
    app().newFile();
    app().setSource(THREE);
    engine.setBreakpoints.mockClear();
    app().toggleBreakpoint(3);
    await settled();
    expect(engine.setBreakpoints).not.toHaveBeenCalled();
    await app().step();
    expect(engine.setBreakpoints.mock.calls).toEqual([[[0x00400008]]]);
  });

  it('gets the breakpoints that were changed while its text was another', async () => {
    const { app, engine } = await openWith(THREE);
    await app().step();
    app().setSource(`new\n${THREE}`);
    app().toggleBreakpoint(3);
    app().setSource(THREE, [2]);
    await settled();
    expect(engine.setBreakpoints).toHaveBeenLastCalledWith([0x00400004]);
  });

  it('does not hold up this one while its run is being paused', async () => {
    const { app, engine, isLive } = await openWith(THREE);
    for (const command of ['step', 'autoStep'] as const) {
      await app().run();
      const pause = later<ReturnType<typeof machine>>();
      engine.pause.mockReturnValueOnce(pause.promise as never);
      app().newFile();
      app().setSource(THREE);
      const done = app()[command]();
      await settled();
      pause.resolve({ ...engine.current, state: 'paused' });
      expect(isLive(app()), command).toBe(true);
      if (command === 'autoStep') void app().pause();
      await done;
    }
  });

  it('is not run in place of the one that Run was for, while an automatic step ends', async () => {
    const { app, engine } = await openWith(THREE);
    const step = later<ReturnType<typeof machine>>();
    engine.step.mockReturnValueOnce(step.promise);
    const walk = app().autoStep();
    await settled();
    const run = app().run();
    app().newFile();
    app().setSource('mine');
    step.resolve({ ...engine.current, state: 'paused', steps: 1 });
    await Promise.all([run, walk]);
    expect(engine.run).not.toHaveBeenCalled();
    expect(app()).toMatchObject({ busy: false, loaded: { source: THREE } });
  });

  it('does not get the steps of a link that the simulator stopped on', async () => {
    const { app, engine, EngineError } = await open();
    for (let i = 0; i < 3; i++) engine.assemble.mockRejectedValueOnce(new EngineError('stopped', 'The simulator was stopped.'));
    await app().openLink(LINK);
    app().openExample(EXAMPLES[2].id);
    await settled();
    engine.status({ phase: 'starting' });
    engine.status({ phase: 'ready', fresh: true });
    await settled();
    expect(engine.step).not.toHaveBeenCalled();
  });

  it('has nothing to say to whoever looks at this one', async () => {
    const { app, engine } = await openWith(THREE);
    await app().step();
    app().newFile();
    for (const patch of [{ output: 'text' }, { state: 'input_wait' }, { state: 'error', error: 'It went wrong.' }] as const) engine.report(patch);
    expect(app()).toMatchObject({ consoleUnread: false, inspector: 'registers', notice: null });
  });

  it('is named when the simulator stops during its run, and only then', async () => {
    const { app, engine } = await openWith(THREE);
    await app().step();
    app().newFile();
    engine.status({ phase: 'starting' });
    expect(app()).toMatchObject({ sim: null, loaded: null, ...info('The simulator stopped, so the run of test.s is over.') });
    app().dismissNotice();
    engine.status({ phase: 'ready', fresh: true });
    await settled();
    engine.status({ phase: 'starting' });
    expect(app().notice).toBeNull();
  });
});
