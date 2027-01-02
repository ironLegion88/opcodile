import { beforeEach, describe, expect, it, vi } from 'vitest';
import { challengeOf, isaOf } from '@/isa';
import { EXAMPLES } from '@/isa/mips32/examples';
import type { TestResult } from '@/lib/engine/types';
import type { AssembleResult, SimConfig, SimState } from '@/lib/types';
import { FakeEngine, machine } from './fake-engine';
import { FakeStorage } from './fake-storage';

/** Where earlier releases kept the program: the shortest way to have one when the app opens. */
const DRAFT = 'mips-studio.source.v1',
  DOC = 'opcodile.doc.v1.', CONFIG = 'mips-studio.config.v1';
const THREE = 'first\nsecond\nthird';

let storage: FakeStorage;

/** The app as it opens: a store of its own, with what the browser kept and an address. */
async function open({ draft, config, search = '', ready = true, session = new FakeStorage() }: { draft?: unknown; config?: unknown; search?: string; ready?: boolean; session?: FakeStorage } = {}) {
  vi.resetModules();
  const engine = new FakeEngine();
  vi.doMock('@/lib/engine', async () => ({ ...await vi.importActual<object>('@/lib/engine/types'), createEngine: () => engine }));
  if (draft !== undefined) storage.setItem(DRAFT, typeof draft === 'string' ? draft : JSON.stringify(draft));
  if (config !== undefined) storage.setItem(CONFIG, JSON.stringify(config));
  const location = { pathname: '/', search };
  vi.stubGlobal('sessionStorage', session);
  const listeners: [string, (e: unknown) => void][] = [], listen = (type: string, listener: (e: unknown) => void) => { listeners.push([type, listener]); };
  const tell = (type: string, e: unknown = {}) => { for (const [of, listener] of listeners) if (of === type) listener(e); };
  const page = { documentElement: { dataset: {} }, visibilityState: 'visible', addEventListener: listen };
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', { location, addEventListener: listen, history: { replaceState: (_: unknown, __: string, url: string) => { location.search = new URL(url, 'http://app').search; } } });
  const { useStudio, ...rest } = await import('@/lib/store');
  const { EngineError } = await import('@/lib/engine');
  const app = () => useStudio.getState();
  app().init();
  if (ready) engine.status({ phase: 'ready', fresh: true });
  await settled();
  /** The Back button of the browser, to an address of this page. */
  const goBack = async (to: string) => { location.search = to; tell('popstate'); await new Promise((done) => setTimeout(done)); };
  return { ...rest, app, engine, EngineError, session, location, goBack, tell, page };
}

/** The app with this program in the editor. */
const openWith = (source: string, breakpoints: number[] = []) =>
  open({ draft: { fileName: 'test.s', source, exampleId: null, breakpoints } });

/** A program as the browser keeps it. */
const stored = (id: string) => JSON.parse(storage.getItem(DOC + id)!);

/** Everything that waits for an answer has had it. */
const settled = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

/** The same with a simulator that answers in turn. */
const quiet = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done)); };

/** A promise to settle by hand. */
function later<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  storage = new FakeStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('document', { documentElement: { dataset: {} } });
  vi.useRealTimers();
});

describe('opening the app', () => {
  it('starts with the first example, assembled and not loaded', async () => {
    const { app, engine } = await open();
    expect(app()).toMatchObject({ fileName: EXAMPLES[0].file, own: false, source: EXAMPLES[0].source, assembledFor: EXAMPLES[0].source, loaded: null });
    expect(engine.load).not.toHaveBeenCalled();
  });

  it('brings back the draft with its breakpoints', async () => {
    const { app, engine } = await openWith(THREE, [2]);
    expect(app()).toMatchObject({ fileName: 'test.s', source: THREE, breakpoints: [2] });
    expect(engine.setBreakpoints).toHaveBeenLastCalledWith([0x00400004]);
  });

  it('ignores a draft it cannot read', async () => {
    const { app } = await open({ draft: '{"source": ' });
    expect(app().fileName).toBe(EXAMPLES[0].file);
  });

  it('works in a browser that refuses storage', async () => {
    const refuse = () => { throw new Error('denied'); };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse, key: refuse, get length() { return refuse(); } });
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
    expect(storage.getItem(CONFIG)).toBe('');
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
    expect(stored(app().doc).source).toBe(THREE);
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
    expect(app()).toMatchObject({ fileName: 'untitled.s', own: false, breakpoints: [], loaded: null });
  });

  it('opens an example loaded, with its breakpoints', async () => {
    const { app, engine } = await openWith(THREE);
    const example = EXAMPLES.find((e) => e.breakpoints.length > 0 && e.id !== EXAMPLES[0].id)!;
    app().openExample(example.id);
    await settled();
    expect(app()).toMatchObject({ source: example.source, loaded: { source: example.source }, breakpoints: example.breakpoints, sim: { state: 'loaded' } });
    expect(engine.setBreakpoints.mock.lastCall?.[0]).toHaveLength(example.breakpoints.length);
  });

});

describe('several programs', () => {
  const names = (list: { name: string }[]) => list.map((p) => p.name);

  it('stay apart: an example or a new one leaves the others alone', async () => {
    const { app } = await openWith(THREE, [2]), mine = app().doc;
    app().openExample(EXAMPLES[1].id);
    app().setSource('changed');
    app().newFile();
    app().setSource('new');
    app().openExample(EXAMPLES[1].id);
    expect(app()).toMatchObject({ source: EXAMPLES[1].source, own: false });
    app().setSource(`${EXAMPLES[1].source}#`);
    expect(app()).toMatchObject({ own: true, fileName: EXAMPLES[1].file.replace('.s', '-2.s') });
    app().openExample(EXAMPLES[2].id);
    app().setSource('text');
    expect(app()).toMatchObject({ own: true, fileName: EXAMPLES[2].file });
    expect(names(app().open)).toEqual(['test.s', EXAMPLES[1].file, 'untitled.s', EXAMPLES[1].file.replace('.s', '-2.s'), EXAMPLES[2].file]);
    app().show(mine);
    expect(app()).toMatchObject({ doc: mine, fileName: 'test.s', source: THREE, breakpoints: [2], own: true });
    expect(storage.entries.size).toBeGreaterThan(3);
    expect(stored(mine)).toMatchObject({ name: 'test.s', source: THREE, breakpoints: [2] });
  });

  it('are still there when the page is opened again, in this browser tab and in another one', async () => {
    const first = await openWith(THREE, [2]);
    first.app().newFile();
    first.app().setSource('second');
    for (const session of [first.session, new FakeStorage()]) {
      const { app } = await open({ session });
      expect(app()).toMatchObject({ source: 'second', fileName: 'untitled.s', own: true });
      expect(names(app().open)).toEqual(['test.s', 'untitled.s']);
    }
  });

  it('keep what the assembler made of them, and their seed', async () => {
    const { app, engine } = await openWith(THREE), mine = app().doc, { assembled } = app();
    app().setSeed(7);
    app().newFile();
    app().setSource('bad\nbad');
    await app().assemble();
    const broken = app().doc;
    expect(app()).toMatchObject({ seed: null, assembled: null });
    engine.assemble.mockClear();
    app().show(mine);
    expect(app()).toMatchObject({ seed: 7, assembled, assembledFor: THREE, problems: [] });
    app().show(broken);
    expect(app().problems).toHaveLength(2);
    await settled();
    expect(engine.assemble).not.toHaveBeenCalled();
  });

  it('assembles one that was edited just before another came to the front', async () => {
    const { app } = await openWith('first'), mine = app().doc;
    app().setSource(THREE);
    app().openExample(EXAMPLES[1].id);
    await settled();
    app().show(mine);
    await settled();
    expect(app()).toMatchObject({ assembledFor: THREE, problems: [] });
  });

  it('finds the machine as it was when its program comes back', async () => {
    const { app, engine, isLive, otherRun } = await openWith(THREE), mine = app().doc;
    await app().run();
    engine.report({ steps: 1 });
    app().openExample(EXAMPLES[1].id);
    await settled();
    expect(app().sim?.state).toBe('paused');
    app().show(mine);
    expect(isLive(app())).toBe(true);
    expect(otherRun(app())).toBeNull();
    await app().step();
    expect(engine.load).toHaveBeenCalledTimes(1);
    expect(app().sim?.steps).toBe(2);
  });

  it('does not stop or restart the one that is opened again', async () => {
    const { app, engine, isLive } = await open();
    await app().run();
    app().openExample(EXAMPLES[0].id);
    await settled();
    expect(engine.pause).not.toHaveBeenCalled();
    expect(engine.load).toHaveBeenCalledTimes(1);
    expect(isLive(app())).toBe(true);
    engine.report({ state: 'paused' });
    const walk = app().autoStep();
    await settled();
    app().openExample(EXAMPLES[0].id);
    expect(app().stepping).toBe(true);
    await app().pause();
    await walk;
  });

  it('takes a notice away with its program, but not one about the simulator', async () => {
    const { app, engine } = await openWith('bad');
    await app().run();
    expect(app().notice?.text).toMatch(/^Fix the error/);
    app().newFile();
    expect(app().notice).toBeNull();
    engine.status({ phase: 'offline', message: 'Cannot reach the simulator' });
    app().openExample(EXAMPLES[1].id);
    expect(app().notice).toMatchObject({ offline: true });
  });

  it('closes one without losing it, and always has one in front', async () => {
    const { app } = await openWith(THREE), mine = app().doc;
    app().close();
    expect(app()).toMatchObject({ fileName: 'untitled.s', own: false });
    expect(names(app().others)).toEqual(['test.s']);
    app().show(mine);
    expect(app().source).toBe(THREE);
    expect(app().others).toEqual([]);
  });

  it('deletes one, and brings it back', async () => {
    const { app } = await openWith(THREE, [2]), mine = app().doc;
    app().remove();
    expect(app()).toMatchObject({ fileName: 'untitled.s', others: [], deleted: { doc: { name: 'test.s' } } });
    expect(storage.getItem(DOC + mine)).toBeNull();
    app().undoDelete();
    await settled();
    expect(app()).toMatchObject({ doc: mine, source: THREE, breakpoints: [2], deleted: null, assembledFor: THREE });
    app().remove();
    app().forgetDeleted();
    app().undoDelete();
    expect(app()).toMatchObject({ deleted: null, others: [] });
  });

  it('brings back all that were deleted, the last one first', async () => {
    const { app } = await openWith(THREE), first = app().doc;
    app().newFile();
    app().setSource('second');
    const second = app().doc;
    app().remove(first);
    app().remove(second);
    expect(app().others).toEqual([]);
    app().undoDelete();
    expect(app()).toMatchObject({ doc: second, source: 'second', deleted: { doc: { id: first } } });
    app().undoDelete();
    expect(app()).toMatchObject({ doc: second, others: [{ name: 'test.s' }], deleted: null });
    expect(stored(first)).toMatchObject({ source: THREE });
    expect(stored(first)).not.toHaveProperty('before');
    app().remove(first);
    app().remove(second);
    app().forgetDeleted();
    app().undoDelete();
    expect(app()).toMatchObject({ others: [], deleted: null });
  });

  it('says once that a closed program is not gone, when nothing else is being said', async () => {
    const { app, engine } = await openWith(THREE), mine = app().doc;
    app().newFile();
    app().close(); // an empty one is gone, and nothing is lost
    expect(app().notice).toBeNull();
    app().newFile();
    await settled();
    engine.assemble.mockRejectedValueOnce(new Error('something else'));
    await app().assemble();
    app().close(mine);
    expect(app().notice).toMatchObject({ text: 'something else' });
    app().show(mine);
    app().close();
    expect(app().notice).toMatchObject({ kind: 'info', text: expect.stringContaining('test.s is closed, not deleted') });
    app().show(mine);
    app().close();
    expect(app().notice).toBeNull();
  });

  it('closes and deletes one that is not in the editor, and leaves the run alone', async () => {
    const { app, engine, runOf } = await openWith(THREE), mine = app().doc;
    app().newFile();
    app().setSource('second');
    const second = app().doc;
    app().show(mine);
    await settled();
    await app().step();
    expect(runOf(app(), mine)).toBe('paused at step 1');
    expect(runOf(app(), second)).toBeNull();
    app().close(second);
    expect(app()).toMatchObject({ doc: mine, open: [{ name: 'test.s' }], others: [{ name: 'untitled.s' }] });
    app().remove(second);
    expect(app()).toMatchObject({ doc: mine, others: [], deleted: { doc: { name: 'untitled.s' } } });
    expect(storage.getItem(DOC + second)).toBeNull();
    app().undoDelete();
    expect(app()).toMatchObject({ doc: mine, others: [{ name: 'untitled.s' }], deleted: null });
    expect(stored(second).source).toBe('second');
    expect(app().sim).toMatchObject({ state: 'paused' });
    expect(engine.load).toHaveBeenCalledTimes(1);
  });

  it('takes another name, in the machine too, but not that of another one', async () => {
    const { app } = await openWith(THREE), mine = app().doc;
    await app().step();
    expect(app().rename(mine, ' lab1.s ')).toBeNull();
    expect(app()).toMatchObject({ fileName: 'lab1.s', loaded: { name: 'lab1.s' }, open: [{ name: 'lab1.s' }] });
    expect(stored(mine).name).toBe('lab1.s');
    app().newFile();
    expect(app().rename(app().doc, 'LAB1.s')).toBe('taken');
    expect(app().rename(app().doc, '  ')).toBe('empty');
    expect(app().rename(app().doc, 'lab2.s')).toBeNull(); // before anything is typed
    app().setSource('second');
    expect(stored(app().doc).name).toBe('lab2.s');
    expect(app().rename(mine, 'first.s')).toBeNull(); // another one is in the editor
    expect(app()).toMatchObject({ fileName: 'lab2.s', loaded: { name: 'first.s' }, open: [{ name: 'first.s' }, { name: 'lab2.s' }] });
  });

  it('says which one is the original while a changed copy has the same name', async () => {
    const { app } = await open(), file = EXAMPLES[0].file, labels = () => [...app().open, ...app().others].map((p) => p.label);
    expect(labels()).toEqual([file]);
    app().setSource('changed');
    expect(labels()).toEqual([file]);
    app().openExample(EXAMPLES[0].id);
    expect(labels()).toEqual([file, `${file} · original`]);
    const copy = app().open[0].id;
    app().close(copy); // it is still under My programs
    expect(labels()).toEqual([`${file} · original`, file]);
    app().rename(copy, 'mine.s');
    expect(labels()).toEqual([file, 'mine.s']);
    app().newFile();
    app().setSource('more');
    app().newFile();
    expect(labels()).toEqual([file, 'untitled.s', 'untitled.s · empty', 'mine.s']);
    app().setSource('even more');
    expect(labels()).toEqual([file, 'untitled.s', 'untitled-2.s', 'mine.s']);
  });

  it('opens a new one beside one that only has another name', async () => {
    const { app } = await open();
    app().newFile();
    app().rename(app().doc, 'lab1.s');
    app().newFile();
    expect(app().open).toMatchObject([{ name: EXAMPLES[0].file }, { name: 'lab1.s' }, { name: 'untitled.s' }]);
    expect(app().fileName).toBe('untitled.s');
  });

  it('is not said to be at a place of its run once it was edited, nor to be paused between two automatic steps', async () => {
    const { app, runOf } = await openWith(THREE), mine = app().doc, walk = app().autoStep();
    await settled();
    expect(app()).toMatchObject({ stepping: true, sim: { state: 'paused' } });
    expect(runOf(app(), mine)).toBe('running');
    await app().pause();
    await walk;
    expect(runOf(app(), mine)).toBe('paused at step 1');
    app().setSource('edited');
    expect(runOf(app(), mine)).toBeNull();
    app().newFile();
    expect(runOf(app(), mine)).toBeNull();
    app().show(mine);
    app().setSource(THREE);
    app().newFile();
    expect(runOf(app(), mine)).toBe('paused at step 1');
  });

  it('can be copied, with its breakpoints', async () => {
    const { app } = await openWith(THREE, [2]), mine = app().doc;
    app().duplicate();
    expect(app()).toMatchObject({ fileName: 'test-2.s', source: THREE, breakpoints: [2], own: true });
    app().setSource('changed');
    expect(stored(mine).source).toBe(THREE);
  });

  it('deletes everything, also what the machine has', async () => {
    const { app, engine, isStuckOn } = await openWith(THREE);
    await app().step();
    engine.report({ output: 'secret' });
    app().newFile();
    app().setSource('more');
    await app().removeAll();
    await settled();
    expect(app()).toMatchObject({ fileName: 'untitled.s', own: false, others: [], loaded: null, sim: { state: 'idle', output: '' } });
    expect(app().open).toHaveLength(1);
    expect([...storage.entries.values()].join()).not.toMatch(/third|more/);
    expect(isStuckOn(THREE)).toBe(false);
  });

  it('says so when a program is not saved, and saves it when there is room', async () => {
    const { app } = await openWith(THREE), big = 'x'.repeat(500);
    expect(app().unsaved).toEqual([]);
    storage.room = storage.used + 100;
    app().setSource(big);
    expect(app().unsaved).toEqual([{ id: app().doc, name: 'test.s', why: 'full' }]);
    expect(app().open.at(-1)).toMatchObject({ name: 'test.s', unsaved: true });
    const waiting = app().doc;
    storage.room = Infinity;
    app().newFile();
    app().setSource('small');
    app().remove();
    expect(app().unsaved).toEqual([]);
    expect(stored(waiting).source).toBe(big);
  });

  it('keeps both texts when another browser tab has changed the program too', async () => {
    const first = await openWith(THREE), second = await open(), id = second.app().doc;
    expect(first.app().doc).toBe(id);
    await second.app().step();
    first.app().setSource('theirs');
    second.app().setSource('mine');
    const { app, takeFormerId } = second;
    expect(app()).toMatchObject({ source: 'mine', fileName: 'test-2.s', loaded: { doc: app().doc, name: 'test-2.s' }, notice: { kind: 'info', text: expect.stringContaining('Your text is now test-2.s') } });
    expect(app().doc).not.toBe(id);
    expect(takeFormerId(app().doc)).toBe(id); // the editor keeps Undo
    expect(takeFormerId(app().doc)).toBeUndefined();
    expect(names(app().open)).toContain('test.s');
    app().show(id);
    expect(app().source).toBe('theirs');
    app().toggleBreakpoint(1);
    first.app().toggleBreakpoint(1);
    expect(first.app()).toMatchObject({ source: 'theirs', fileName: 'test-3.s', breakpoints: [1] });
  });

  it('only closes one that another browser tab has changed since', async () => {
    const first = await openWith(THREE), { app } = await open();
    first.app().setSource('theirs');
    app().remove();
    expect(app()).toMatchObject({ deleted: null, others: [{ name: 'test.s' }], notice: { text: expect.stringContaining('not deleted') } });
  });

  it('passes over one that another browser tab has deleted', async () => {
    const first = await openWith(THREE), mine = first.app().doc;
    first.app().newFile();
    first.app().setSource('second');
    const { app } = await open(); // it has not looked at the first one yet
    first.app().show(mine);
    first.app().remove();
    app().show(mine);
    expect(app()).toMatchObject({ source: 'second', open: [{ name: 'untitled.s' }] });
    app().close();
    expect(app()).toMatchObject({ fileName: 'untitled.s', own: false });
  });

  it('lists what other browser tabs have written when it is asked to', async () => {
    const first = await openWith(THREE), { app } = await open();
    first.app().newFile();
    first.app().setSource('second');
    expect(app().others).toEqual([]);
    app().refresh();
    expect(names(app().others)).toEqual(['untitled.s']);
  });

  it('leaves alone one that the simulator was stopped on', async () => {
    const { app, engine, EngineError, isStuckOn } = await openWith('first'), good = app().doc;
    app().newFile();
    engine.assemble.mockRejectedValueOnce(Object.assign(new EngineError('stopped', 'Stopped'), { begun: true }));
    app().setSource(THREE);
    await app().assemble();
    const stuck = app().doc;
    app().show(good);
    app().setSource('second');
    await app().assemble(); // an answer for another text says nothing about it
    vi.useFakeTimers();
    app().setSource('third');
    engine.assemble.mockClear();
    app().show(stuck);
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.assemble).not.toHaveBeenCalled();
    expect(app().notice).toMatchObject({ text: expect.stringContaining('has not tried again') });
    expect(isStuckOn(THREE)).toBe(true);
  });
});

describe('a program in two browser tabs', () => {
  type App = Awaited<ReturnType<typeof open>>;
  /** The second one is told when the first one has stored something. */
  const both = async () => { const first = await openWith(THREE, [2]), second = await open(); return { first, second, tell: () => second.tell('storage', { key: DOC + first.app().doc }) }; };
  /** Each store finds its own page under the one global name. */
  const inTab = ({ page }: App) => vi.stubGlobal('document', page);

  it('has the newest text in both, and is not stored again for that', async () => {
    const { first, second, tell } = await both();
    first.app().setSource('theirs', [1]);
    const before = storage.getItem(DOC + first.app().doc);
    tell();
    expect(second.app()).toMatchObject({ doc: first.app().doc, source: 'theirs', breakpoints: [1], notice: null });
    expect(storage.getItem(DOC + first.app().doc)).toBe(before);
    second.app().setSource('mine');
    first.tell('storage', { key: DOC + first.app().doc });
    expect(first.app()).toMatchObject({ source: 'mine', open: [{ name: 'test.s' }], others: [] });
  });

  it('ends the run of the earlier text and is assembled', async () => {
    const { first, second, tell } = await both();
    await second.app().run();
    vi.useFakeTimers();
    first.app().setSource('theirs');
    tell();
    await vi.advanceTimersByTimeAsync(1000);
    expect(second.engine.pause).toHaveBeenCalledTimes(1);
    expect(second.app()).toMatchObject({ assembledFor: 'theirs', loaded: { source: THREE } });
  });

  it('goes on running if only its breakpoints were changed, which count at once', async () => {
    const { first, second, tell } = await both();
    await second.app().run();
    first.app().toggleBreakpoint(3);
    tell();
    await settled();
    expect(second.engine.pause).not.toHaveBeenCalled();
    expect(second.engine.setBreakpoints).toHaveBeenLastCalledWith([0x00400004, 0x00400008]);
  });

  it('runs although its breakpoints are changed while it is being loaded', async () => {
    const { first, second, tell } = await both();
    second.engine.setBreakpoints.mockImplementationOnce(async () => { first.app().toggleBreakpoint(3); tell(); });
    await second.app().run();
    expect(second.engine.run).toHaveBeenCalledTimes(1);
    expect(second.app()).toMatchObject({ breakpoints: [2, 3], loaded: { name: 'test.s' } });
  });

  it('goes on stepping by itself if only its breakpoints were changed', async () => {
    const first = await openWith(THREE), second = await open(), walk = second.app().autoStep();
    await settled();
    first.app().toggleBreakpoint(3);
    second.tell('storage', { key: DOC + first.app().doc });
    expect(second.app()).toMatchObject({ breakpoints: [3], stepping: true });
    await second.app().pause();
    await walk;
  });

  it('catches up when it is looked at again, and not before', async () => {
    const { first, second, tell } = await both();
    inTab(second);
    second.page.visibilityState = 'hidden';
    first.app().setSource('theirs');
    tell();
    expect(second.app().source).toBe(THREE);
    second.page.visibilityState = 'visible';
    second.tell('visibilitychange');
    expect(second.app().source).toBe('theirs');
  });

  it('keeps a text that is not saved, and both in the end', async () => {
    const { first, second, tell } = await both(), id = first.app().doc;
    storage.room = storage.used + 20;
    second.app().setSource('x'.repeat(500));
    storage.room = Infinity;
    first.app().setSource('theirs');
    tell();
    expect(second.app().source).toHaveLength(500);
    second.app().setSource('mine');
    expect(second.app()).toMatchObject({ fileName: 'test-2.s', source: 'mine' });
    expect(stored(id).source).toBe('theirs');
  });

  it('stays here when it is deleted there, and is stored again with the next change', async () => {
    const { first, second, tell } = await both(), id = first.app().doc;
    first.app().remove();
    tell();
    expect(second.app()).toMatchObject({ doc: id, source: THREE });
    second.app().setSource('again');
    expect(stored(id)).toMatchObject({ name: 'test.s', source: 'again' });
  });

  it('can be brought back when it is closed here after it was deleted there', async () => {
    const { first, second } = await both(), id = first.app().doc;
    second.app().remove();
    first.tell('storage', { key: DOC + id });
    first.app().close();
    expect(first.app()).toMatchObject({ notice: null, others: [], deleted: { doc: { name: 'test.s', source: THREE } } });
    first.app().undoDelete();
    expect(first.app()).toMatchObject({ source: THREE, deleted: null });
    expect(stored(first.app().doc).source).toBe(THREE);
  });

  it('is two programs, and the page says so, if it is renamed here before the change from there has come', async () => {
    const { first, second } = await both(), id = first.app().doc;
    first.app().newFile();
    second.app().setSource('theirs');
    first.app().rename(id, 'lab1.s');
    expect(first.app()).toMatchObject({ fileName: 'untitled.s', open: [{ name: 'lab1.s' }, { name: 'test.s' }, { name: 'untitled.s' }] });
    expect(first.app().notice?.text).toMatch(/^test\.s was changed in another browser tab too\. Your text is now lab1\.s/);
  });

  it('has its new name when the deletion of another one makes room for it', async () => {
    const { first, second } = await both();
    first.app().duplicate();
    const other = first.app().doc;
    first.app().show(first.app().open[0].id);
    storage.room = storage.used + 20;
    first.app().setSource('x'.repeat(THREE.length + 300));
    storage.room = Infinity;
    second.app().setSource('theirs');
    first.app().remove(other);
    expect(first.app()).toMatchObject({ fileName: 'test-2.s', unsaved: [], deleted: { doc: { id: other } } });
    expect(stored(first.app().doc)).toMatchObject({ name: 'test-2.s' });
    expect(first.app().notice?.text).toContain('Your text is now test-2.s');
  });

  it('is told to be two programs when the deletion of the one in the editor makes room, open or not', async () => {
    for (const shut of [false, true]) {
      storage = new FakeStorage();
      vi.stubGlobal('localStorage', storage);
      const { first, second } = await both(), id = first.app().doc;
      storage.room = storage.used + 20;
      first.app().setSource('x'.repeat(THREE.length + 300));
      storage.room = Infinity;
      second.app().setSource('theirs');
      storage.room = storage.used;
      first.app().newFile();
      if (shut) first.app().close(id);
      storage.room = Infinity;
      first.app().openExample(EXAMPLES[1].id);
      first.app().remove();
      expect(first.app().notice?.text).toBe(`test.s was changed in another browser tab too. Your text is now test-2.s, and the other one is ${shut ? 'kept too' : 'open beside it'}.`);
    }
  });

  it('is gone in both when all work is deleted in one, and is not stored again', async () => {
    const { first, second } = await both(), cleared = { key: 'opcodile.cleared.v1' };
    await second.app().step();
    second.engine.report({ output: 'secret' });
    second.app().duplicate();
    second.app().remove();
    await first.app().removeAll();
    inTab(second);
    second.page.visibilityState = 'hidden';
    second.tell('storage', cleared);
    expect(second.app().own).toBe(true);
    second.page.visibilityState = 'visible';
    second.tell('visibilitychange');
    await settled();
    expect(second.app()).toMatchObject({ fileName: 'untitled.s', own: false, others: [], deleted: null, loaded: null, sim: { state: 'idle', output: '' } });
    second.app().toggleBreakpoint(1);
    expect([...storage.entries.values()].join()).not.toMatch(/first|third/);
    // What is written afterwards is no older work
    second.app().setSource('new');
    first.tell('storage', { key: DOC + second.app().doc });
    second.tell('storage', cleared);
    expect(second.app().source).toBe('new');
    const third = await open();
    expect(third.app().source).toBe('new');
    third.app().setSource('newer');
    third.tell('visibilitychange'); // all work was deleted before this one was opened
    expect(third.app().source).toBe('newer');
    await first.app().removeAll();
    third.tell('storage', cleared); // one that is looked at does not wait
    expect(third.app()).toMatchObject({ fileName: 'untitled.s', own: false });
  });

  it('hears of its errors although an edit made it a program of its own', async () => {
    const { first, second } = await both(), answer = later<never>();
    first.engine.step.mockReturnValueOnce(answer.promise);
    const done = first.app().step();
    await settled();
    second.app().setSource('theirs');
    first.app().setSource('mine');
    first.app().dismissNotice();
    expect(first.app().fileName).toBe('test-2.s');
    answer.reject(new first.EngineError('refused', 'Not now'));
    await done;
    expect(first.app().notice).toMatchObject({ text: 'Not now' });
  });

  it('is up to date also if another one was in front', async () => {
    const { first, second, tell } = await both(), id = first.app().doc;
    second.app().openExample(EXAMPLES[1].id);
    await settled();
    first.app().setSource('theirs');
    tell();
    expect(second.app().source).toBe(EXAMPLES[1].source);
    second.app().show(id);
    await settled();
    expect(second.app()).toMatchObject({ source: 'theirs', assembledFor: 'theirs' });
  });

  it('is in the list as soon as it is written, and other entries change nothing', async () => {
    const { first, second } = await both();
    first.app().newFile();
    first.app().setSource('new');
    second.tell('storage', { key: CONFIG });
    expect(second.app().others).toEqual([]);
    second.tell('storage', { key: DOC + first.app().doc });
    expect(second.app().others).toMatchObject([{ name: 'untitled.s' }]);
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
    storage.setItem('mips-studio.speed.v1', '1000');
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

  it('does not take another program with the same text for the one that ran', async () => {
    const { app, isLive } = await openWith(THREE);
    await app().step();
    app().newFile();
    app().setSource(THREE);
    await app().assemble();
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
    expect(stored(app().doc).breakpoints).toEqual([2]);
  });

  it('move with their lines, and stop there', async () => {
    const { app, engine } = await openWith(THREE, [2]);
    app().setSource(`\n${THREE}`, [3]);
    expect(app().breakpoints).toEqual([3]);
    expect(stored(app().doc).breakpoints).toEqual([3]);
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
    expect(JSON.parse(storage.getItem(CONFIG)!)).toEqual({ forwarding: false });
    expect(app()).toMatchObject({ applying: false, notice: { kind: 'info', text: 'Timed from here on.' }, sim: { config: { forwarding: false } } });
    expect(app().sim).not.toHaveProperty('message');
  });

  it('goes to the simulator as the part that changed, and is saved whole', async () => {
    const { app, engine } = await openWith(THREE);
    const l1d = { size: 4096, block: 16, assoc: 2, write_policy: 'write-back', replacement: 'lru', miss_penalty: 20 };
    engine.setConfig.mockResolvedValueOnce(machine({ config: { l1d } as never }));
    await app().setConfig({ l1d: { miss_penalty: 20 } });
    expect(engine.setConfig).toHaveBeenLastCalledWith({ l1d: { miss_penalty: 20 } });
    expect(JSON.parse(storage.getItem(CONFIG)!)).toEqual({ l1d });
  });

  it('stays as it was when the simulator refuses a value', async () => {
    const { app, engine, EngineError } = await openWith(THREE);
    engine.current = machine({ config: { ex_cycles: { multiply: 4, divide: 10 } } as never });
    await app().setConfig({});
    engine.setConfig.mockRejectedValueOnce(new EngineError('refused', 'between 1 and 100'));
    await app().setConfig({ ex_cycles: { multiply: 0 } });
    expect(app()).toMatchObject({ notice: { kind: 'error', text: 'between 1 and 100' }, sim: { config: { ex_cycles: { multiply: 4, divide: 10 } } } });
    expect(JSON.parse(storage.getItem(CONFIG)!)).toEqual({ ex_cycles: { multiply: 4, divide: 10 } });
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

  it('keeps the errors of the program in the editor, or finds them again', async () => {
    const { app, engine, EngineError } = await openWith('bad'), broken = app().doc;
    const stopped = () => new EngineError('stopped', 'Stopped');
    app().newFile();
    await settled();
    const slow = later<AssembleResult>();
    engine.assemble.mockReturnValueOnce(slow.promise);
    app().setSource(THREE);
    const other = app().assemble();
    app().show(broken);
    slow.reject(stopped());
    await other;
    expect(app().problems).toHaveLength(1);
    engine.assemble.mockRejectedValueOnce(stopped()); // it is assembled once more, for Run
    await app().run();
    expect(app().problems).toEqual([]);
    engine.status({ phase: 'ready', fresh: true });
    await settled();
    expect(app().problems).toHaveLength(1);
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

  it('show their example alone, and the other programs are where they were without the link', async () => {
    const mine = { fileName: 'test.s', source: THREE, exampleId: null, breakpoints: [2] };
    const linked = await open({ draft: mine, search: `?example=${example.id}&step=2&theme=dark` });
    expect(linked.app()).toMatchObject({ fileName: example.file, open: [{ name: example.file }], others: [{ name: 'test.s' }] });
    await linked.app().step();
    expect(linked.location.search).toContain('step=2'); // opened again, it goes to the same step
    expect((await open()).app()).toMatchObject({ fileName: 'test.s', source: THREE, breakpoints: [2] });
  });

  it('leave the address when the learner goes on to something else, which is there when the page is opened again', async () => {
    const ways: ((app: Awaited<ReturnType<typeof open>>['app']) => void)[] = [(app) => app().setSource('mine'), (app) => app().newFile(), (app) => app().openExample(EXAMPLES[2].id), (app) => app().close()];
    for (const go of ways) {
      const { app, location, session } = await open({ search: `?example=${example.id}&step=2&input=5&tab=stack&theme=dark` });
      go(app);
      expect(location.search, String(go)).toBe('?theme=dark');
      const { source } = app();
      expect((await open({ session, search: location.search })).app().source, String(go)).toBe(source);
      storage.clear();
    }
  });

  it('stay away when the Back button leads to their address, but only once they were left', async () => {
    const link = `?example=${example.id}&step=2`, { app, location, goBack } = await open({ search: link });
    await goBack(link);
    expect(location.search).toBe(link);
    location.search = ''; // on another page
    app().newFile();
    await goBack(link);
    expect(location.search).toBe('');
  });

  it('open an example at a step, on a tab', async () => {
    const { app, engine } = await open({ search: `?example=${example.id}&step=5&tab=stack` });
    expect(engine.step).toHaveBeenCalledWith(5);
    expect(app()).toMatchObject({ fileName: example.file, loaded: { source: example.source }, inspector: 'stack', sim: { steps: 5 } });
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

  it('say so if they name an example that does not exist, and leave the program and the machine alone', async () => {
    const mine = { fileName: 'mine.s', source: THREE, exampleId: null, breakpoints: [2] };
    const { app, engine, location, goBack } = await open({ draft: mine, search: '?example=no-such-example&step=3&theme=dark' });
    expect(app()).toMatchObject({
      fileName: 'mine.s', source: THREE, breakpoints: [2], assembledFor: THREE, loaded: null, busy: false,
      notice: { kind: 'info', text: 'There is no example called “no-such-example”. All examples are on Learn.', link: { href: '/learn#examples', text: 'See the examples' } },
    });
    expect(engine.load).not.toHaveBeenCalled();
    await new Promise((done) => setTimeout(done));
    expect(location.search).toBe('?theme=dark'); // a reload does not say it again
    await goBack('?example=no-such-example');
    expect(location.search).toBe('');

    const long = await open({ search: `?example=${'🐊'.repeat(500)}` });
    expect(long.app().notice?.text).toBe(`There is no example called “${'🐊'.repeat(60)}…”. All examples are on Learn.`);
    await new Promise((done) => setTimeout(done)); // or the address of the next test would change
  });

  it('go no further than 5,000 steps, and ignore steps and tabs that make no sense', async () => {
    const far = await open({ search: `?example=${example.id}&step=9999999` });
    expect(far.engine.step.mock.calls[0]).toEqual([5000]);
    const odd = await open({ search: `?example=${example.id}&step=soon&tab=secrets` });
    expect(odd.engine.step).not.toHaveBeenCalled();
    expect(odd.app()).toMatchObject({ inspector: 'registers', sim: { state: 'loaded' } });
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
    expect(otherRun(app(), true)).toBe('The machine still holds test.s, which has not run yet.'); // its data is in memory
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

  it('makes room for an example at once if its run has not begun', async () => {
    const { app, engine, isLive } = await open();
    for (const example of EXAMPLES.slice(0, 3)) {
      app().openExample(example.id);
      await settled();
      expect(isLive(app())).toBe(true);
    }
    expect(engine.load).toHaveBeenCalledTimes(3);
  });

  it('runs an example that is run as soon as it is opened', async () => {
    const { app, engine, isLive } = await open();
    const loads = later<ReturnType<typeof machine>>();
    engine.load.mockReturnValueOnce(loads.promise);
    app().openExample(EXAMPLES[0].id); // it has been assembled already, so Run does not wait for that
    const run = app().run();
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

  it('does not have its late errors shown beside this one', async () => {
    const begun = ['stepBack', 'provideInput', 'pause'];
    for (const [command, request] of [['step', 'load'], ['step', 'step'], ['stepBack', 'stepBack'], ['run', 'load'], ['run', 'run'], ['autoStep', 'load'], ['autoStep', 'step'], ['reset', 'load'],
      ['provideInput', 'input'], ['pause', 'pause'], ['openLink', 'load'], ['openLink', 'step']] as const) {
      for (const left of [true, false]) {
        storage = new FakeStorage();
        vi.stubGlobal('localStorage', storage);
        const { app, engine, EngineError } = await openWith(THREE), answer = later<never>(), which = `${command}, ${request}, ${left}`;
        if (begun.includes(command)) await app().step();
        if (command === 'pause') await app().run();
        engine[request].mockReturnValueOnce(answer.promise);
        const done = command === 'provideInput' ? app().provideInput('1') : command === 'openLink' ? app().openLink(LINK) : app()[command]();
        await settled();
        expect(engine[request], which).toHaveBeenCalled();
        if (left) app().newFile();
        answer.reject(new EngineError('refused', 'Not now'));
        await done;
        await settled();
        expect(app(), which).toMatchObject({ busy: false, stepping: false, notice: left ? null : { kind: 'error', text: 'Not now' } });
      }
    }
  });

  it('does not keep this one from being assembled when its own text is refused', async () => {
    const { app, engine, EngineError } = await openWith(THREE), answer = later<never>();
    app().setSource('left');
    engine.assemble.mockReturnValueOnce(answer.promise);
    void app().assemble();
    app().newFile(); // an example would be assembled again when it is loaded
    const { source } = app();
    answer.reject(new EngineError('refused', 'Not now'));
    await settled();
    expect(app()).toMatchObject({ source, assembledFor: source, notice: null });
  });

  it('still has it said that the simulator cannot be reached, or that the page has a fault', async () => {
    for (const fault of ['unreachable', null] as const) {
      const { app, engine, EngineError } = await openWith(THREE), answer = later<never>();
      engine.step.mockReturnValueOnce(answer.promise);
      const done = app().step();
      await settled();
      app().newFile();
      answer.reject(fault ? new EngineError(fault, 'No answer') : new TypeError('No answer'));
      await done;
      expect(app().notice).toMatchObject({ text: 'No answer', offline: fault ? true : undefined });
    }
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

describe('a file from the computer', () => {
  const file = (text: BlobPart, name = 'from-home.s') => new File([text], name);

  it('opens beside the other programs and is assembled', async () => {
    const { app } = await openWith(THREE);
    await app().openFile(file('nop\r\nnop\n'));
    await settled();
    expect(app()).toMatchObject({ fileName: 'from-home.s', source: 'nop\nnop\n', assembledFor: 'nop\nnop\n', own: true, challenge: null, notice: null });
    expect(app().open.map((o) => o.name)).toContain('test.s');
  });

  it('opens with its challenge if it was saved with a result', async () => {
    const { app } = await open();
    const result = '# --- Opcodile result 1\n# challenge: mips32/sum-array, version 1\n# checked: 2 of 2 tests passed\n';
    await app().openFile(file(`nop\n${result}`));
    expect(app()).toMatchObject({ challenge: 'mips32/sum-array', source: 'nop\n', solved: {}, notice: null }); // what a file says proves nothing
    await app().openFile(file(`nop\n${result.replace('sum-array', 'no-such')}`, 'new.s'));
    expect(app()).toMatchObject({ challenge: null, fileName: 'new.s', notice: { kind: 'info', text: 'new.s is for the challenge “mips32/no-such”, which this page does not have. If you have a file of that challenge, open it first.' } });
  });

  it('is refused if it is no program, and nothing changes', async () => {
    const { app } = await openWith(THREE);
    for (const [bad, why] of [
      [file('a\0b', 'a.zip'), 'a.zip is not a text file, so it cannot be a program.'], [file(' '.repeat(1_000_001), 'b.s'), 'b.s is too large to be a program.'],
      [Object.assign(file('x', 'c.s'), { arrayBuffer: () => Promise.reject(new Error('gone')) }), 'c.s could not be read.'],
    ] as const) {
      await app().openFile(bad);
      expect(app()).toMatchObject({ source: THREE, notice: { kind: 'error', text: why } });
    }
  });
});

describe('a challenge', () => {
  /** One that leaves the settings alone, and one that brings its own. */
  const PLAIN = 'mips32/sum-array', TIMED = 'mips32/no-stalls';
  const [plain, timed] = [PLAIN, TIMED].map((id) => challengeOf(id)!), draft = (id: string) => `challenge/${id}`;
  const SOLVED = 'opcodile.challenge.v1.';
  const DEFAULTS: SimConfig = { ...timed.timing!, forwarding: false, predictor: 'taken' };
  const answer = (patch: Partial<TestResult> = {}): TestResult =>
    ({ status: 'passed', message: null, line: null, expected: null, actual: null, costs: { instructions: 9, cycles: 20, stalls: 2 }, goals: [], ...patch });

  /** The app with a simulator that says its settings, and a program of the learner's. */
  const start = async (more: Parameters<typeof open>[0] = {}) => {
    const it = await open({ draft: { fileName: 'test.s', source: THREE, exampleId: null, breakpoints: [] }, ready: false, ...more });
    it.engine.current = machine({ config: DEFAULTS });
    it.engine.status({ phase: 'ready', fresh: true });
    await settled();
    it.engine.setConfig.mockClear();
    return { ...it, mine: it.app().doc, config: () => it.engine.current.config };
  };

  it('opens beside the other programs, and changes nothing in the machine', async () => {
    const { app, engine, mine, config } = await start();
    await app().step();
    expect(app().openChallenge(TIMED)).toBe(true);
    await settled();
    expect(app()).toMatchObject({ doc: draft(TIMED), fileName: 'no-stalls.s', source: timed.starter, challenge: TIMED, test: 0, own: false, sim: { steps: 1 }, loaded: { doc: mine } });
    expect(app().open.map((o) => o.name)).toEqual(['test.s', 'no-stalls.s']);
    expect(engine.loadTest).not.toHaveBeenCalled();
    expect(config()).toEqual(DEFAULTS);
    app().show(mine);
    expect(app()).toMatchObject({ challenge: null, sim: { steps: 1 } });
    expect(app().openChallenge('mips32/no-such')).toBe(false);
    expect(app().doc).toBe(mine);
  });

  it('starts from its first test, or from the one that is chosen', async () => {
    const { app, engine, isLive, runOf, mine } = await start();
    app().openChallenge(PLAIN);
    app().setSource(THREE);
    await app().step();
    expect(engine.loadTest.mock.calls).toEqual([[THREE, plain.spec, 0]]);
    expect(app().loaded).toMatchObject({ doc: draft(PLAIN), challenge: { id: PLAIN, test: 0 } });
    await app().step();
    expect(engine.loadTest).toHaveBeenCalledTimes(1);
    expect(runOf(app(), draft(PLAIN))).toBe('paused at step 2');

    app().setTest(1);
    expect(isLive(app())).toBe(false);
    expect(runOf(app(), draft(PLAIN))).toBeNull();
    app().show(mine);
    expect(runOf(app(), draft(PLAIN))).toBeNull();
    app().show(draft(PLAIN));
    expect(app().test).toBe(1);
    await app().step();
    expect(engine.loadTest).toHaveBeenLastCalledWith(THREE, plain.spec, 1);
    expect(app().sim?.steps).toBe(1);
    await app().reset();
    expect(engine.loadTest).toHaveBeenCalledTimes(3);
    app().setTest(7);
    expect(app().test).toBe(1);
    expect(engine.load).not.toHaveBeenCalled();
  });

  it('ends a run when another test is chosen, but not when the same one is', async () => {
    const { app, engine } = await start();
    app().openChallenge(PLAIN);
    app().setSource(THREE);
    await app().run();
    app().setTest(0);
    expect(engine.pause).not.toHaveBeenCalled();
    app().setTest(1);
    expect(engine.pause).toHaveBeenCalledTimes(1);
  });

  it('leaves the learner their settings if it has none', async () => {
    const { app, engine, settingsFrom } = await start();
    app().openChallenge(PLAIN);
    app().setSource(THREE);
    await app().step();
    expect(settingsFrom(app())).toBeNull();
    await app().setConfig({ forwarding: true });
    expect(engine.setConfig.mock.calls).toEqual([[{ forwarding: true }]]);
  });

  it('has its own settings while the machine holds it, and the learner gets theirs back with the next program', async () => {
    const { app, engine, mine, config, settingsFrom } = await start({ config: { forwarding: false } });
    await app().setConfig({ predictor: '2bit' });
    const own = config(), saved = storage.getItem(CONFIG);
    expect(JSON.parse(saved!)).toEqual(own);
    app().openChallenge(TIMED);
    app().setSource(THREE);
    await app().run();
    expect(config()).toEqual(timed.timing);
    expect(app().sim).toMatchObject({ state: 'running' });
    // After the program is there, so that the run before is not timed again, and before it runs
    const order = (f: { mock: { invocationCallOrder: number[] } }) => f.mock.invocationCallOrder.at(-1)!;
    expect(order(engine.loadTest)).toBeLessThan(order(engine.setConfig));
    expect(order(engine.setConfig)).toBeLessThan(order(engine.run));
    expect(settingsFrom(app())).toBe(timed.spec.title);

    engine.report({ state: 'finished' });
    await app().setConfig({ forwarding: false });
    expect(config()).toEqual(timed.timing);
    expect(app().notice).toMatchObject({ kind: 'info', text: expect.stringContaining(timed.spec.title) });
    app().show(mine);
    await settled();
    expect(config()).toEqual(timed.timing); // it still holds the challenge
    await app().setConfig({ forwarding: false });
    expect(config()).toEqual(timed.timing);

    await app().step();
    expect(config()).toEqual(own);
    expect(app().sim?.config).toEqual(own);
    expect(settingsFrom(app())).toBeNull();
    expect(storage.getItem(CONFIG)).toBe(saved);
  });

  it('gives the settings back also when nothing takes its place', async () => {
    for (const how of ['errors', 'everything deleted'] as const) {
      storage = new FakeStorage();
      vi.stubGlobal('localStorage', storage);
      const { app, config } = await start();
      app().openChallenge(TIMED);
      app().setSource(THREE);
      await app().step();
      expect(config()).toEqual(timed.timing);
      if (how === 'errors') { app().setSource('bad'); await app().reset(); } else await app().removeAll();
      expect(app().loaded).toBeNull();
      expect(config(), how).toEqual(DEFAULTS);
    }
  });

  it('leaves everything as it was if the program cannot run the test', async () => {
    const { app, engine, EngineError, mine, config } = await start();
    await app().step();
    app().openChallenge(TIMED);
    app().setSource(THREE);
    engine.loadTest.mockRejectedValueOnce(new EngineError('refused', 'There is no label sum.'));
    await app().step();
    expect(app()).toMatchObject({ busy: false, notice: { kind: 'error', text: 'There is no label sum.' }, loaded: { doc: mine }, sim: { steps: 1 } });
    expect(engine.setConfig).not.toHaveBeenCalled();
    expect(config()).toEqual(DEFAULTS);
  });

  it('is loaded again before it runs if its settings did not arrive', async () => {
    const { app, engine, EngineError, config } = await start();
    app().openChallenge(TIMED);
    app().setSource(THREE);
    engine.setConfig.mockRejectedValueOnce(new EngineError('unreachable', 'gone'));
    await app().run();
    expect(engine.run).not.toHaveBeenCalled();
    expect(app()).toMatchObject({ busy: false, loaded: null, notice: { text: 'gone' } });
    await app().run();
    expect(engine.loadTest).toHaveBeenCalledTimes(2);
    expect(config()).toEqual(timed.timing);
    expect(engine.run).toHaveBeenCalledTimes(1);
  });

  it('does not leave its settings to a program that is loaded right after it', async () => {
    const { app, engine, config, mine } = await start();
    app().openChallenge(TIMED);
    app().setSource(THREE);
    await settled();
    const first = app().step();
    app().show(mine);
    await Promise.all([first, app().reset()]);
    await settled();
    expect(app().loaded).toMatchObject({ doc: mine });
    expect(engine.current.state).toBe('loaded');
    expect(config()).toEqual(DEFAULTS);
  });

  it('has the learner\'s settings in a simulator that starts anew, and its own again when it is run', async () => {
    for (const saves of [true, false]) {
      storage = new FakeStorage();
      vi.stubGlobal('localStorage', storage);
      const { app, engine, config } = await start();
      storage.refuses = !saves;
      await app().setConfig({ predictor: '1bit' });
      const own = config();
      app().openChallenge(TIMED);
      app().setSource(THREE);
      await app().step();
      engine.status({ phase: 'starting' });
      engine.current = machine({ config: DEFAULTS });
      engine.status({ phase: 'ready', fresh: true });
      await settled();
      expect(config()).toEqual(own);
      await app().step();
      expect(config()).toEqual(timed.timing);
    }
  });

  it('does not mix up the settings when it is run while the simulator starts', async () => {
    const changed: SimConfig = { ...DEFAULTS, predictor: '1bit' };
    for (const saved of [changed, undefined]) for (const before of ['nothing', 'another program', 'the challenge']) {
      const which = `${saved ? 'saved' : 'default'} settings, ${before} before`;
      storage = new FakeStorage();
      vi.stubGlobal('localStorage', storage);
      if (saved) storage.setItem(CONFIG, JSON.stringify(saved));
      const { app, engine } = await open({ draft: { fileName: 'test.s', source: THREE, exampleId: null, breakpoints: [] }, ready: false });
      const mine = app().doc, ready = later<void>();
      engine.current = machine({ config: DEFAULTS });
      if (before !== 'nothing') {
        engine.status({ phase: 'ready', fresh: true });
        await settled();
        if (before === 'another program') await app().step();
      }
      app().openChallenge(TIMED);
      app().setSource(THREE);
      await app().assemble();
      if (before === 'the challenge') await app().step();
      engine.status({ phase: 'starting' });
      engine.current = machine({ config: DEFAULTS });
      engine.answerInTurn(ready.promise);
      const run = app().run();
      await settled();
      engine.status({ phase: 'ready', fresh: true });
      ready.resolve();
      await run;
      await quiet();
      expect(engine.current, which).toMatchObject({ state: 'running', config: timed.timing });
      engine.report({ state: 'finished' });
      engine.status({ phase: 'ready', fresh: false }); // it had been slow
      await quiet();
      app().show(mine);
      await app().step();
      await quiet();
      expect(engine.current.config, which).toEqual(saved ?? DEFAULTS);
      await app().setConfig({ predictor: '2bit' });
      expect(JSON.parse(storage.getItem(CONFIG)!), which).toEqual({ ...DEFAULTS, predictor: '2bit' });
    }
  });

  it('is not taken for the learner\'s settings when the simulator was slow while those were on their way back', async () => {
    const { app, engine, mine, config } = await start();
    app().openChallenge(TIMED);
    app().setSource(THREE);
    await app().step();
    app().show(mine);
    await settled();
    engine.answerInTurn();
    const step = app().step();
    engine.status({ phase: 'ready', fresh: false }); // it asks for the state before the program is there
    await step;
    await quiet();
    expect(config()).toEqual(DEFAULTS);
    app().show(draft(TIMED));
    await app().step();
    app().show(mine);
    await app().step();
    await quiet();
    expect(config()).toEqual(DEFAULTS);
  });

  it('has left its settings in a server that an earlier page used, and the learner gets theirs back', async () => {
    for (const config of [{ ...DEFAULTS, predictor: '1bit' as const }, '{', undefined]) {
      storage = new FakeStorage();
      vi.stubGlobal('localStorage', storage);
      if (config) storage.setItem(CONFIG, typeof config === 'string' ? config : JSON.stringify(config));
      const { app, engine } = await open({ draft: { fileName: 'test.s', source: THREE, exampleId: null, breakpoints: [] }, ready: false });
      engine.current = machine({ state: 'paused', config: timed.timing! });
      engine.status({ phase: 'ready', fresh: false });
      await settled();
      expect(app().sim).toMatchObject({ state: 'paused' });
      await app().step();
      expect(engine.current.config).toEqual(typeof config === 'object' ? config : timed.timing); // nobody knows better
    }
  });

  it('is checked test by test, and then solved with what the test of its goal costs', async () => {
    const { app, engine, mine } = await start();
    app().openChallenge(TIMED);
    app().setSource(THREE);
    const at = timed.spec.test.findIndex((t) => t.name === timed.spec.goal![0].test);
    expect(at).toBeGreaterThan(0);
    const slow = later<TestResult>(), costs = { instructions: 200, cycles: 245, stalls: 0 };
    engine.check.mockImplementation(async (_, __, n) => (n === at ? slow.promise : answer()));
    const check = app().check();
    await settled();
    expect(app().checked).toMatchObject({ source: THREE, running: true, results: [{ status: 'passed' }] });
    void app().check(); // one at a time
    app().setSource('edited meanwhile');
    app().show(mine);
    expect(app().checked).toBeNull();
    slow.resolve(answer({ costs }));
    await check;
    expect(engine.check.mock.calls).toEqual(timed.spec.test.map((_, n) => [THREE, timed.spec, n]));
    expect(app().solved).toEqual({ [TIMED]: { version: timed.spec.version, source: THREE, costs } });
    expect(JSON.parse(storage.getItem(SOLVED + TIMED)!)).toMatchObject({ solved: true, source: THREE });
    app().show(draft(TIMED));
    expect(app().checked).toMatchObject({ source: THREE, running: false, results: timed.spec.test.map(() => ({ status: 'passed' })) });
    expect(engine.loadTest).not.toHaveBeenCalled();
    expect((await start()).app().solved).toHaveProperty([TIMED]); // when the page is opened again
  });

  it('is not solved by a program that fails a test or misses a goal, and the other tests are run all the same', async () => {
    const { app, engine } = await start();
    await app().check(); // no challenge, nothing to check
    expect(engine.check).not.toHaveBeenCalled();
    app().openChallenge(PLAIN);
    for (const status of ['failed', 'goal-missed'] as const) {
      engine.check.mockClear();
      engine.check.mockResolvedValueOnce(answer({ status, message: 'no' }));
      await app().check();
      expect(app().checked!.results.map((r) => r.status)).toEqual([status, ...plain.spec.test.slice(1).map(() => 'passed')]);
    }
    expect(app().solved).toEqual({});
  });

  it('runs no further test after one that does not end, or if none can run', async () => {
    const { app, engine, EngineError } = await start();
    app().openChallenge(PLAIN);
    for (const result of [answer({ status: 'not-built', costs: null }), answer({ status: 'failed', costs: { instructions: 20_001, cycles: 1, stalls: 0 } })]) {
      engine.check.mockClear();
      engine.check.mockResolvedValueOnce(result);
      await app().check();
      expect(engine.check).toHaveBeenCalledTimes(1);
      expect(app().checked).toMatchObject({ running: false, results: [result] });
    }
    engine.check.mockRejectedValueOnce(new EngineError('refused', 'This challenge cannot be used.'));
    await app().check();
    expect(app()).toMatchObject({ checked: { running: false, results: [] }, notice: { text: 'This challenge cannot be used.' }, solved: {} });
  });

  it('stays unsolved if all work is deleted during its check, here or in another browser tab', async () => {
    for (const here of [true, false]) {
      const { app, engine, tell } = await start();
      app().openChallenge(PLAIN);
      app().setSource(THREE);
      const slow = later<TestResult>();
      engine.check.mockReturnValueOnce(slow.promise);
      const check = app().check();
      if (here) await app().removeAll();
      else {
        for (const key of [...storage.entries.keys()].filter((k) => k.startsWith('opcodile.'))) storage.removeItem(key);
        storage.setItem('opcodile.cleared.v1', 'by another one');
      }
      slow.resolve(answer());
      await check;
      expect(app().solved).toEqual({});
      expect([...storage.entries.keys()].filter((k) => k.startsWith(SOLVED))).toEqual([]);
      tell('storage', { key: 'opcodile.cleared.v1' });
      await settled();
      app().openChallenge(PLAIN);
      expect(app()).toMatchObject({ source: plain.starter, checked: null, test: 0, solved: {} });
    }
  });

  it('is said to be forgotten later if the browser has no room', async () => {
    const { app } = await start();
    app().openChallenge(PLAIN);
    app().setSource(THREE);
    storage.removeItem(`opcodile.versions.v1.${draft(PLAIN)}`); // which would make room
    storage.room = storage.used;
    await app().check();
    expect(app().solved).toHaveProperty([PLAIN]);
    expect(app().notice).toMatchObject({ kind: 'error', text: expect.stringContaining(`“${plain.spec.title}” is solved, but this browser has no room left`) });
  });

  it('is solved in every browser tab', async () => {
    const { app, tell } = await start(), key = SOLVED + PLAIN;
    storage.setItem(key, '{"solved": true, "version": 1}');
    tell('storage', { key });
    expect(app().solved).toEqual({ [PLAIN]: { version: 1 } });
  });

  it('shows the draft of another browser tab in place of what it starts with', async () => {
    const { app, tell } = await start(), key = DOC + draft(PLAIN);
    app().openChallenge(PLAIN);
    expect(app().own).toBe(false);
    storage.setItem(key, JSON.stringify({ name: 'sum-array.s', source: THREE, rev: 'theirs', origin: { kind: 'challenge', id: PLAIN } }));
    tell('storage', { key });
    expect(app()).toMatchObject({ doc: draft(PLAIN), source: THREE, own: true, challenge: PLAIN });
    app().setSource('mine');
    expect(stored(draft(PLAIN)).source).toBe('mine');
  });

  it('stays solved when its draft is deleted, and starts anew', async () => {
    const { app } = await start();
    app().openChallenge(PLAIN);
    app().setSource(THREE);
    await app().check();
    app().setTest(1);
    app().remove();
    expect(app().solved[PLAIN]).toEqual({ version: plain.spec.version, costs: { instructions: 1, cycles: 5, stalls: 0 } });
    app().openChallenge(PLAIN);
    expect(app()).toMatchObject({ source: plain.starter, own: false, checked: null, test: 0 });
    // Undo puts the draft where the challenge is open as it starts
    app().undoDelete();
    await settled();
    expect(app()).toMatchObject({ doc: draft(PLAIN), source: THREE, own: true, solved: { [PLAIN]: { source: THREE } } });
    expect(app().assembledFor).toBe(THREE);
  });

  /** A challenge as its author hands it out. The fake simulator reads JSON. */
  const OWN = 'mips32/week-3';
  const own = (patch: object = {}, name = 'week-3.toml') => {
    const { solution: _, ...spec } = plain.spec;
    return new File([JSON.stringify({ ...spec, id: 'week-3', version: 1, title: 'Week 3', topic: 'Course', starter: 'begin\n', ...patch })], name);
  };

  it('opens from a file, is checked and solved, and is there when the page is opened again', async () => {
    const { app, engine, session } = await start();
    expect(await app().openFile(own({ solution: [{ file: 'solution.s', name: 'One' }] }))).toBe(true);
    await settled();
    expect(app()).toMatchObject({ doc: draft(OWN), fileName: 'week-3.s', source: 'begin\n', challenge: OWN, own: false, notice: null });
    const { spec } = app().fromFiles[0];
    expect(spec).toMatchObject({ id: 'week-3', topic: 'Course' });
    for (const key of ['starter', 'solution']) expect(spec).not.toHaveProperty(key); // the simulator gets the rest with each check
    app().setSource(THREE);
    await app().step();
    expect(engine.loadTest).toHaveBeenLastCalledWith(THREE, spec, 0);
    await app().check();
    expect(engine.check).toHaveBeenLastCalledWith(THREE, spec, spec.test.length - 1);
    expect(app().solved[OWN]).toMatchObject({ version: 1, source: THREE });

    const again = await open({ session });
    expect(again.app()).toMatchObject({ doc: draft(OWN), source: THREE, challenge: OWN, fromFiles: [{ spec: { title: 'Week 3' } }] });
    expect(again.app().solved[OWN]).toBeDefined();
    const other = await open({ search: '?challenge=week-3', session: new FakeStorage() });
    expect(other.app().challenge).toBe(OWN);
  });

  it('begins with an empty program if its file says nothing else', async () => {
    const { app } = await start();
    await app().openFile(own({ starter: undefined }, 'WEEK-3.TOML'));
    expect(app().source).toBe(isaOf().newFile);
  });

  it('is refused with the words of the simulator, and nothing changes', async () => {
    const { app, engine, EngineError } = await start(), before = app().doc;
    engine.readChallenge.mockRejectedValueOnce(new EngineError('refused', "test 'four': there is no key register"));
    const bytes = (...b: number[]) => new File([new Uint8Array(b)], 'a.toml');
    for (const [bad, why] of [
      [own(), "week-3.toml cannot be opened as a challenge: test 'four': there is no key register."],
      [own({ id: 'sum-array' }), 'week-3.toml has the id “sum-array”, which a challenge of this site has. Give yours another one.'],
      [bytes(0x61, 0xE9), 'a.toml is not UTF-8. Save it with that encoding.'], [new File([' '.repeat(1_000_001)], 'b.toml'), 'b.toml is too large to be a challenge.'],
    ] as const) {
      expect(await app().openFile(bad)).toBe(false);
      expect(app()).toMatchObject({ doc: before, source: THREE, fromFiles: [], notice: { kind: 'error', text: why } });
    }
  });

  it('waits for a simulator that still starts, and says so', async () => {
    const { app, engine } = await open({ ready: false }), read = later<Awaited<ReturnType<typeof engine.readChallenge>>>();
    engine.readChallenge.mockReturnValueOnce(read.promise);
    const done = app().openFile(own());
    await quiet();
    expect(app().notice).toMatchObject({ kind: 'info', text: 'week-3.toml opens as soon as the simulator is ready.' });
    engine.status({ phase: 'ready', fresh: true });
    const { starter: _, ...rest } = JSON.parse(await own().text());
    read.resolve({ challenge: rest, timing: null });
    expect(await done).toBe(true);
    expect(app()).toMatchObject({ challenge: OWN, notice: null });
  });

  it('says that it did not open if the simulator is stopped before it has read it', async () => {
    const { app, engine, EngineError } = await open({ ready: false }), read = later<Awaited<ReturnType<typeof engine.readChallenge>>>();
    engine.readChallenge.mockReturnValueOnce(read.promise);
    const done = app().openFile(own());
    await quiet();
    read.reject(new EngineError('stopped', 'The simulator was stopped.'));
    expect(await done).toBe(false);
    expect(app()).toMatchObject({ fromFiles: [], notice: { kind: 'error', text: 'week-3.toml was not opened, because the simulator stopped meanwhile. Open it again once the simulator is ready.' } });
  });

  it('does not come back after all work was deleted while it was read', async () => {
    const { app, engine } = await start(), read = later<Awaited<ReturnType<typeof engine.readChallenge>>>();
    engine.readChallenge.mockReturnValueOnce(read.promise);
    const done = app().openFile(own());
    await quiet();
    await app().removeAll();
    read.resolve({ challenge: JSON.parse(await own().text()), timing: null });
    expect(await done).toBe(false);
    expect(app()).toMatchObject({ challenge: null, fromFiles: [] });
  });

  it('forgets what its tests said when another version of its file is opened, here or in another browser tab', async () => {
    for (const where of ['here', 'elsewhere'] as const) {
      storage = new FakeStorage();
      vi.stubGlobal('localStorage', storage);
      const { app, engine, config, tell, mine, isLive, settingsFrom } = await start();
      const timing = timed.timing!;
      await app().openFile(own({ timing }));
      app().setSource(THREE);
      app().setTest(1);
      await app().step();
      await app().check();
      app().showHint();
      expect(config()).toEqual(timing);
      expect(settingsFrom(app())).toBe('Week 3');
      if (where === 'elsewhere') app().show(mine); // also what is put aside

      const next = own({ version: 2, title: 'Week 3, corrected', test: [...plain.spec.test, { name: 'one more', registers_after: { $s0: 1 } }] });
      if (where === 'here') await app().openFile(next);
      else {
        const key = SOLVED + OWN, stored = JSON.parse(storage.getItem(key)!), { starter, ...spec } = JSON.parse(await next.text());
        storage.setItem(key, JSON.stringify({ ...stored, file: { spec, timing: null, starter } }));
        tell('storage', { key });
        await settled();
        expect(app()).toMatchObject({ doc: mine, source: THREE });
        app().show(draft(OWN));
      }
      await settled();
      expect(app(), where).toMatchObject({ challenge: OWN, source: THREE, test: 0, checked: null, hints: 0, loaded: null });
      expect(app().solved[OWN].version).toBe(1);
      expect(isLive(app())).toBe(false);
      expect(config()).toEqual(DEFAULTS);
      if (where === 'here') expect(app().notice).toMatchObject({ kind: 'info', text: '“Week 3, corrected” has the same id as “Week 3”, “week-3”, and took its place.' });
      await app().step();
      expect(engine.loadTest.mock.lastCall![1].test).toHaveLength(plain.spec.test.length + 1);
    }
  });

  it('is not solved by a check of the version before', async () => {
    const { app, engine } = await start(), last = later<TestResult>();
    await app().openFile(own());
    app().setSource(THREE);
    engine.check.mockResolvedValueOnce(answer()).mockReturnValueOnce(last.promise);
    const done = app().check();
    await settled();
    await app().openFile(own({ teaches: 'Something else.' }));
    last.resolve(answer());
    await done;
    expect(app()).toMatchObject({ checked: null, solved: {} });
  });

  it('is removed, and the program for it stays', async () => {
    const { app, config } = await start();
    await app().openFile(own({ timing: timed.timing }));
    app().setSource(THREE);
    await app().step();
    app().removeChallenge(OWN);
    await settled();
    expect(app()).toMatchObject({ challenge: null, source: THREE, fileName: 'week-3.s', fromFiles: [], loaded: null, notice: { text: '“Week 3” is removed. Your program week-3.s stays under My programs.' } });
    expect(config()).toEqual(DEFAULTS);
    expect(app().openChallenge(OWN)).toBe(false);
    await app().step();
    expect(app()).toMatchObject({ loaded: { challenge: null }, sim: { steps: 1 } });
    // Here again, it runs as the challenge's test and does not go on as the program without one
    await app().openFile(own());
    expect(app()).toMatchObject({ challenge: OWN, source: THREE, loaded: null });
    await app().step();
    expect(app()).toMatchObject({ loaded: { challenge: { id: OWN, test: 0 } }, sim: { steps: 1 } });
  });

  it('is loaded as its file is now, if that changes while the simulator loads it', async () => {
    for (const change of ['replaced', 'removed', 'removed, with another program in front'] as const) {
      storage = new FakeStorage();
      vi.stubGlobal('localStorage', storage);
      const { app, engine, tell, config } = await start(), key = SOLVED + OWN, slow = later<SimState>();
      await app().openFile(own({ timing: timed.timing }));
      app().setSource(THREE);
      await settled();
      engine.loadTest.mockReturnValueOnce(slow.promise);
      const step = app().step();
      await settled();
      const { file, ...rest } = JSON.parse(storage.getItem(key)!), now = { ...file, spec: { ...file.spec, teaches: 'Something else.' } };
      if (change === 'replaced') storage.setItem(key, JSON.stringify({ ...rest, file: now })); else storage.removeItem(key);
      tell('storage', { key });
      if (change.endsWith('front')) app().newFile();
      slow.resolve(machine({ state: 'loaded', config: DEFAULTS }));
      await step;
      await settled();
      if (change === 'replaced') expect(engine.loadTest).toHaveBeenLastCalledWith(THREE, now.spec, 0);
      else expect(engine.loadTest, change).toHaveBeenCalledTimes(1);
      if (change.endsWith('front')) expect(app()).toMatchObject({ loaded: null, sim: { state: 'idle' } });
      else expect(app(), change).toMatchObject({ source: THREE, loaded: { challenge: change === 'replaced' ? { id: OWN, test: 0 } : null }, sim: { steps: 1 } });
      expect(config(), change).toEqual(change === 'replaced' ? timed.timing : DEFAULTS);
    }
  });

  it('makes room for a program when it is removed', async () => {
    const { app, mine } = await start();
    await app().openFile(own({ brief: 'long '.repeat(1000) }));
    app().show(mine);
    storage.room = storage.used;
    app().setSource(`${THREE}\n${'nop\n'.repeat(200)}`);
    expect(app().unsaved).toHaveLength(1);
    app().removeChallenge(OWN);
    expect(app()).toMatchObject({ unsaved: [], notice: { text: '“Week 3” is removed.' } });
    expect(stored(app().doc).source).toBe(app().source);
  });

  it('closes when it is removed as it starts, here or in another browser tab', async () => {
    const a = await start(), b = await open({ session: new FakeStorage() });
    await a.app().openFile(own());
    b.tell('storage', { key: SOLVED + OWN });
    expect(b.app().openChallenge(OWN)).toBe(true);
    a.app().removeChallenge(OWN);
    b.tell('storage', { key: SOLVED + OWN });
    await settled();
    for (const { app } of [a, b]) {
      expect(app()).toMatchObject({ challenge: null, fromFiles: [] });
      expect(app().open.map((o) => o.name)).not.toContain('week-3.s');
    }
  });

  it('is kept for this visit if the browser has no room, and says so', async () => {
    const { app } = await start();
    storage.room = storage.used;
    await app().openFile(own());
    expect(app()).toMatchObject({ challenge: OWN, notice: { kind: 'error', text: 'This browser has no room left, so “Week 3” is gone when you close this page.' } });
  });

  it('is found by a saved result', async () => {
    const { app } = await start();
    await app().openFile(own());
    await app().openFile(new File(['nop\n# --- Opcodile result 1\n# challenge: mips32/week-3, version 1\n'], 'from-home.s'));
    expect(app()).toMatchObject({ challenge: OWN, source: 'nop\n', notice: null });
  });

  it('gets back a draft that was deleted from the list while it is open as it starts', async () => {
    const { app, mine } = await start();
    app().openChallenge(PLAIN);
    app().setSource(THREE);
    app().show(mine);
    app().remove(draft(PLAIN));
    app().openChallenge(PLAIN);
    await app().run();
    app().undoDelete();
    await settled();
    expect(app()).toMatchObject({ doc: draft(PLAIN), source: THREE, own: true, deleted: null, sim: { state: 'paused' } });
  });

  it('starts again in place, and Undo brings the draft back', async () => {
    const { app, mine, deletedText } = await start();
    app().startAgain(); // not a challenge
    expect(app()).toMatchObject({ doc: mine, source: THREE, deleted: null });
    app().openChallenge(PLAIN);
    app().startAgain(); // at its start
    expect(app().deleted).toBeNull();
    app().setSource(THREE);
    await app().check();
    app().showHint();
    app().startAgain();
    await settled();
    expect(app()).toMatchObject({ doc: draft(PLAIN), source: plain.starter, own: false, checked: null, assembledFor: plain.starter });
    expect(app().solved[PLAIN]).not.toHaveProperty('source');
    expect(deletedText(app().deleted!)).toBe('sum-array.s is back at its start.');
    app().undoDelete();
    await settled();
    expect(app()).toMatchObject({ doc: draft(PLAIN), source: THREE, own: true, deleted: null, solved: { [PLAIN]: { source: THREE } } });
    app().remove();
    expect(deletedText(app().deleted!)).toBe('sum-array.s was deleted.');
  });

  it('does not start again over what another browser tab has written, and shows that', async () => {
    const { app } = await start(), key = DOC + draft(PLAIN);
    app().openChallenge(PLAIN);
    app().setSource(THREE);
    storage.setItem(key, JSON.stringify({ ...stored(draft(PLAIN)), source: 'theirs', rev: 'theirs' }));
    app().startAgain();
    expect(stored(draft(PLAIN)).source).toBe('theirs');
    expect(app()).toMatchObject({ source: 'theirs', deleted: null, notice: { kind: 'info', text: 'sum-array.s was changed in another browser tab, so it did not start over. This is how it is there.' } });
  });

  it('makes room for another program when it starts again', async () => {
    const { app, mine } = await start();
    app().openChallenge(PLAIN);
    app().setSource('long'.repeat(500));
    app().show(mine);
    for (const key of [...storage.entries.keys()].filter((k) => k.startsWith('opcodile.versions.'))) storage.removeItem(key); // which would make room
    storage.room = storage.used;
    app().setSource(`${THREE}\nfourth`);
    expect(app().unsaved).toHaveLength(1);
    app().show(draft(PLAIN));
    app().startAgain();
    expect(app()).toMatchObject({ source: plain.starter, unsaved: [] });
    expect(stored(mine).source).toBe(`${THREE}\nfourth`);
  });

  it('is not loaded twice when a test is stepped through while Run loads it', async () => {
    const { app, engine } = await start();
    app().openChallenge(PLAIN);
    app().setSource(THREE);
    const run = app().run(), through = app().stepThrough(0);
    await through;
    await run;
    expect(engine.loadTest).toHaveBeenCalledTimes(1);
    expect(app()).toMatchObject({ busy: false, sim: { state: 'running' } });
    await app().stepThrough(0);
    expect(app()).toMatchObject({ busy: false, sim: { steps: 0, state: 'loaded' } });
  });

  it('puts the machine at the start of the test that is stepped through', async () => {
    const { app, engine } = await start();
    app().openChallenge(PLAIN);
    app().setSource(THREE);
    await app().stepThrough(1);
    expect(engine.loadTest.mock.calls).toEqual([[THREE, plain.spec, 1]]);
    expect(app()).toMatchObject({ test: 1, loaded: { challenge: { id: PLAIN, test: 1 } }, sim: { steps: 0, state: 'loaded' } });
    await app().stepThrough(1); // it is there
    expect(engine.loadTest).toHaveBeenCalledTimes(1);
    await app().step();
    await app().stepThrough(1);
    expect(app()).toMatchObject({ test: 1, sim: { steps: 0, state: 'loaded' } });
    await app().step();
    await app().stepThrough(0);
    expect(app()).toMatchObject({ test: 0, loaded: { challenge: { id: PLAIN, test: 0 } }, sim: { steps: 0, state: 'loaded' } });
  });

  it('keeps its hints and whether it is folded while another program is open', async () => {
    const { app, mine } = await start();
    app().openChallenge(PLAIN);
    app().showHint();
    app().showHint();
    app().setFolded(true);
    app().show(mine);
    expect(app()).toMatchObject({ hints: 0, folded: false });
    app().openChallenge(PLAIN);
    expect(app()).toMatchObject({ hints: 2, folded: true });
  });

  it('opens from a link beside the other programs, and the address does not open it again', async () => {
    const mine = { fileName: 'mine.s', source: THREE, exampleId: null, breakpoints: [] };
    for (const id of ['sum-array', PLAIN]) {
      const { app, location, session, goBack } = await open({ draft: mine, search: `?challenge=${id}&theme=dark` });
      expect(app()).toMatchObject({ challenge: PLAIN, source: plain.starter, assembledFor: plain.starter, loaded: null, busy: false, notice: null });
      expect(app().open.map((o) => o.name)).toEqual(['mine.s', 'sum-array.s']);
      await new Promise((done) => setTimeout(done));
      expect(location.search).toBe('?theme=dark');
      await goBack(`?challenge=${id}`);
      expect(location.search).toBe('');
      app().setSource('my answer');
      expect((await open({ session, search: `?challenge=${id}` })).app()).toMatchObject({ source: 'my answer', own: true });
      await new Promise((done) => setTimeout(done));
      storage.clear();
    }
  });

  it('is said not to exist if a link names one that does not, and the program stays', async () => {
    const { app, location } = await open({ draft: { fileName: 'mine.s', source: THREE, exampleId: null, breakpoints: [] }, search: '?challenge=no-such&theme=dark' });
    expect(app()).toMatchObject({
      fileName: 'mine.s', source: THREE, challenge: null, assembledFor: THREE,
      notice: { kind: 'info', text: 'There is no challenge called “no-such”. All challenges are on Practice.', link: { href: '/practice', text: 'See the challenges' } },
    });
    await new Promise((done) => setTimeout(done));
    expect(location.search).toBe('?theme=dark');
  });

  it('is an ordinary program as a copy', async () => {
    const { app } = await start();
    app().openChallenge(PLAIN);
    app().setSource(THREE);
    app().duplicate();
    expect(app()).toMatchObject({ fileName: 'sum-array-2.s', source: THREE, challenge: null });
    app().openChallenge(PLAIN);
    expect(app().doc).toBe(draft(PLAIN));
  });

  it('is told apart from a program of the same name', async () => {
    const { app } = await open({ draft: { fileName: 'sum-array.s', source: THREE, exampleId: null, breakpoints: [] } });
    app().openChallenge(PLAIN);
    expect(app().open.map((o) => o.label)).toEqual(['sum-array.s', 'sum-array.s · start']);
  });

  it('never loses a text or mixes up the settings, whatever the learner does', async () => {
    const numbers = (seed: number) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
    for (let seed = 1; seed <= 40; seed++) {
      storage = new FakeStorage();
      vi.stubGlobal('localStorage', storage);
      const next = numbers(seed * 7919), pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
      const session = new FakeStorage(), log: string[] = [], alive = new Set<string>([THREE]);
      let it = await start({ session }), own = DEFAULTS, typed = 0, solved = false;
      for (let n = 0; n < 40; n++) {
        const { app, engine } = it, { doc, source, own: isOwn } = app();
        const what = pick(['edit', 'edit', 'edit', 'challenge', 'challenge', 'timed', 'timed', 'example', 'new', 'show', 'close', 'remove', 'undo', 'step', 'step', 'run', 'reset', 'config', 'test', 'check', 'restart', 'reload']);
        log.push(what);
        // Every other time the next thing begins before this one is done
        const done: Promise<unknown>[] = [];
        switch (what) {
          case 'edit': {
            const text = `line ${++typed}\n${pick(['', 'bad', 'more'])}`;
            app().setSource(text);
            if (isOwn) alive.delete(source);
            alive.add(text);
            break;
          }
          case 'challenge': app().openChallenge(PLAIN); break;
          case 'timed': app().openChallenge(TIMED); break;
          case 'example': app().openExample(pick(EXAMPLES).id); break;
          case 'new': app().newFile(); break;
          case 'show': app().show(pick([...app().open, ...app().others]).id); break;
          case 'close': app().close(); break;
          case 'remove': app().remove(doc); if (isOwn) alive.delete(source); break;
          case 'undo': { const back = app().deleted?.doc.source; app().undoDelete(); if (back !== undefined) alive.add(back); break; }
          case 'step': done.push(app().step()); break;
          case 'run': done.push(app().run()); break;
          case 'reset': done.push(app().reset()); break;
          case 'config': {
            await settled();
            if (engine.current.state === 'running') await app().pause();
            const locked = it.settingsFrom(app()) !== null, predictor = pick(['taken', 'not-taken', '1bit', '2bit'] as const);
            await app().setConfig({ predictor });
            if (!locked) own = { ...own, predictor };
            break;
          }
          case 'test': app().setTest(pick([0, 1])); break;
          case 'check': done.push(app().check()); break;
          case 'restart':
            await settled();
            engine.status({ phase: 'starting' });
            engine.current = machine({ config: DEFAULTS });
            engine.status({ phase: 'ready', fresh: true });
            break;
          case 'reload': await settled(); it = await start({ session, draft: undefined }); break;
        }
        if (next() < 0.5) { await Promise.all(done); await settled(); }
        const why = `seed ${seed}: ${log.join(', ')}`, now = it.app();
        const there = new Set([...storage.entries].filter(([k]) => k.startsWith(DOC)).map(([, v]) => JSON.parse(v).source as string));
        for (const text of alive) if (!there.has(text)) expect.fail(`${JSON.stringify(text)} is lost. ${why}`);
        if (now.source !== it.sourceOf(now.doc)) expect.fail(`The editor shows another text than is kept. ${why}`);
        if (solved && !(PLAIN in now.solved || TIMED in now.solved)) expect.fail(`A challenge is not solved any more. ${why}`);
        solved ||= PLAIN in now.solved || TIMED in now.solved;
      }
      await settled();
      const { app, engine } = it, why = `seed ${seed}: ${log.join(', ')}`;
      expect(engine.current.config, why).toEqual(it.settingsFrom(app()) === null ? own : timed.timing);
      if (app().loaded && app().sim) expect(app().sim!.config, why).toEqual(engine.current.config);
      const saved = storage.getItem(CONFIG);
      if (saved) expect(JSON.parse(saved), why).toEqual(own);
    }
  });
});
