import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isaOf } from '@/isa';
import type { ChallengeSpec } from '@/isa/challenge';
import { isProgramKey, openDocuments, visible, type Documents, type Version } from '@/lib/documents';
import { FakeStorage } from './fake-storage';

const { examples: EXAMPLES, newFile: EMPTY, challenges: [{ spec: TASK, starter: STARTER }, { spec: OTHER }] } = isaOf();
const DOC = 'opcodile.doc.v1.', VERSIONS = 'opcodile.versions.v1.', LAYOUT = 'opcodile.layout.v1', IMPORTED = 'opcodile.imported.v1';
/** A challenge, its draft and what is kept of it once it is solved. */
const C = `${TASK.isa}/${TASK.id}`, MINE = `challenge/${C}`, SOLVED = `opcodile.challenge.v1.${C}`;
const DRAFT = 'mips-studio.source.v1', REPLACED = 'mips-studio.replaced.v1';

let local: FakeStorage;
beforeEach(() => { local = new FakeStorage(); });

/** A browser tab, which can be loaded again. */
function tab(session = new FakeStorage()) {
  const t = { session, docs: openDocuments(local, session), reload: () => { t.docs = openDocuments(local, session); return t.docs; } };
  return t;
}
const json = (key: string) => JSON.parse(local.getItem(key)!);
const storedDocs = () => [...local.entries.keys()].filter((k) => k.startsWith(DOC)).map(json);
const front = (docs: Documents) => docs.get(docs.layout.left.front)!;
const tabs = (docs: Documents) => docs.layout.left.tabs.map((id) => docs.get(id)!.name);
const mine = (source = 'mine', name = 'mine.s') => ({ name, source });

describe('programs that nobody has changed', () => {
  it('begin with the first example, and nothing is stored as a document', () => {
    const { docs } = tab();
    expect(front(docs)).toMatchObject({ name: EXAMPLES[0].file, source: EXAMPLES[0].source, breakpoints: EXAMPLES[0].breakpoints, origin: { kind: 'example', id: EXAMPLES[0].id } });
    expect(docs.isUnchanged(docs.layout.left.front)).toBe(true);
    expect(docs.list()).toEqual([]);
  });

  it('have a tab each, and come to the front if they are open', () => {
    const { docs } = tab();
    const id = docs.openExample(EXAMPLES[1].id), empty = docs.openNew();
    expect(tabs(docs)).toEqual([EXAMPLES[0].file, EXAMPLES[1].file, 'untitled.s']);
    expect(docs.openExample(EXAMPLES[1].id)).toBe(id);
    expect(docs.layout.left.front).toBe(id);
    expect(docs.openNew()).toBe(empty);
    expect(docs.layout.left.tabs).toHaveLength(3);
    expect(docs.openExample('nothing')).toBeNull();
  });

  it('stay as they are with other breakpoints or another name, also after the page is opened again', () => {
    const t = tab(), id = t.docs.layout.left.front;
    expect(t.docs.edit(id, EXAMPLES[0].source, [1, 2])).toEqual({ id, saved: 'saved' });
    t.docs.rename(id, 'other.s');
    expect(front(t.reload())).toMatchObject({ name: 'other.s', breakpoints: [1, 2] });
    expect(storedDocs()).toEqual([]);
  });

  it('become a document with the first new text, and the original opens beside it', () => {
    const t = tab(), id = t.docs.layout.left.front;
    expect(t.docs.edit(id, 'changed\r\ntext\rhere', [2])).toEqual({ id, saved: 'saved' });
    expect(storedDocs()).toMatchObject([{ id, name: EXAMPLES[0].file, source: 'changed\ntext\nhere', breakpoints: [2], origin: { kind: 'example', id: EXAMPLES[0].id } }]);
    expect(t.docs.versions(id)).toMatchObject([{ why: 'opened', source: EXAMPLES[0].source }]);
    const original = t.docs.openExample(EXAMPLES[0].id)!;
    expect(original).not.toBe(id);
    expect(tabs(t.docs)).toEqual([EXAMPLES[0].file, EXAMPLES[0].file]); // the original keeps its name
    t.docs.edit(original, 'changed too');
    expect(t.docs.get(original)!.name).toBe(EXAMPLES[0].file.replace('.s', '-2.s'));
    expect(t.reload().get(id)!.source).toBe('changed\ntext\nhere');
  });
});

describe('documents', () => {
  it('stay when their tab is closed, and there is always a program in front', () => {
    const { docs } = tab(), first = docs.layout.left.front;
    const { id } = docs.add(mine()), other = docs.add(mine('other', 'other.s'));
    docs.show(id);
    docs.close(id);
    expect(docs.layout.left.front).toBe(other.id);
    docs.close(other.id);
    expect(docs.layout.left.front).toBe(first);
    docs.close(first);
    expect(front(docs)).toMatchObject({ name: 'untitled.s', source: EMPTY });
    expect(docs.list().map((d) => d.name).sort()).toEqual(['mine.s', 'other.s']);
    expect(docs.show(id)).toBe(true);
    expect(front(docs).source).toBe('mine');
    expect(docs.show('nothing')).toBe(false);
  });

  it('have names of their own', () => {
    const { docs } = tab();
    docs.add(mine('a'));
    const b = docs.add(mine('b')), c = docs.add(mine('c', 'MINE.S')), plain = docs.add(mine('d', 'notes')), plain2 = docs.add(mine('e', 'notes'));
    expect([b, c, plain, plain2].map(({ id }) => docs.get(id)!.name)).toEqual(['mine-2.s', 'MINE-3.S', 'notes', 'notes-2']);
    expect(docs.rename(b.id, ' Mine.s ')).toBe('taken');
    expect(docs.rename(b.id, '  ')).toBe('empty');
    expect(docs.rename(b.id, ' lab.s ')).toMatchObject({ saved: 'saved' });
    docs.close(b.id);
    docs.rename(b.id, 'lab1.s'); // also while it is closed
    expect(json(DOC + b.id)).toMatchObject({ name: 'lab1.s', source: 'b' });
  });

  it('come last changed first', () => {
    vi.useFakeTimers({ now: 1000 });
    const { docs } = tab(), ids = ['a', 'b', 'c'].map((s) => { vi.advanceTimersByTime(10); return docs.add(mine(s, `${s}.s`)).id; });
    vi.advanceTimersByTime(10);
    docs.edit(ids[0], 'again');
    expect(docs.list().map((d) => [d.name, d.changed])).toEqual([['a.s', 1040], ['c.s', 1030], ['b.s', 1020]]);
    vi.useRealTimers();
  });

  it('can be deleted and brought back, with their versions', () => {
    const { docs } = tab(), { id } = docs.add(mine());
    docs.addVersion(id, 'run', 'before');
    const removed = docs.remove(id)!;
    expect([...local.entries.keys()].filter((k) => k.includes(id))).toEqual([]);
    expect(docs.layout.left.tabs).not.toContain(id);
    docs.add(mine('another'));
    const back = docs.restore(removed);
    expect(docs.get(back.id)).toMatchObject({ name: 'mine-2.s', source: 'mine' });
    expect(docs.versions(back.id)).toMatchObject([{ source: 'before' }]);
    expect(docs.layout.left.tabs).not.toContain(back.id);
    expect(docs.remove(docs.openNew())).toBeNull(); // only closed
  });

  it('can all be deleted, with the programs of earlier releases but not the settings', () => {
    local.setItem(DRAFT, JSON.stringify({ fileName: 'old.s', source: 'old' }));
    local.setItem('mips-studio.config.v1', '{}');
    const t = tab();
    t.docs.add(mine());
    t.docs.removeAll();
    expect([...local.entries.keys()]).toEqual(['mips-studio.config.v1', 'opcodile.cleared.v1']);
    expect(front(t.docs).source).toBe(EMPTY);
    expect(t.reload().list()).toEqual([]);
  });
});

describe('the format', () => {
  it('needs only a name and a text, and keeps what it does not know', () => {
    local.setItem(`${DOC}x`, JSON.stringify({ name: 'x.s', source: 'one\r\ntwo', folder: 'lab 1', origin: { kind: 'course', week: 3 } }));
    const { docs } = tab();
    expect(docs.list()).toMatchObject([{ id: 'x', isa: isaOf().id, source: 'one\ntwo', breakpoints: [], rev: '', changed: 0 }]);
    docs.edit('x', 'three');
    expect(json(`${DOC}x`)).toMatchObject({ source: 'three', folder: 'lab 1', origin: { kind: 'course', week: 3 } });
  });

  it('leaves entries alone that it cannot read', () => {
    const damaged = { a: '{"name": ', b: '5', c: '{"name": "c.s"}', d: 'null', e: '' };
    for (const [id, raw] of Object.entries(damaged)) local.setItem(DOC + id, raw);
    const { docs } = tab();
    expect(docs.list()).toEqual([]);
    const { id, saved } = docs.add({ ...mine(), origin: { kind: 'challenge', id: 'x' } }, 'a');
    expect(id).not.toBe('a');
    expect(saved).toBe('changed-elsewhere');
    expect(docs.get(id)!.origin).toEqual({ kind: 'challenge', id: 'x' }); // so the draft can still be found
    docs.edit(id, 'more');
    for (const [key, raw] of Object.entries(damaged)) expect(local.getItem(DOC + key)).toBe(raw);
  });

  it('closes a program of an instruction set that it does not know', () => {
    local.setItem(`${DOC}x`, JSON.stringify({ ...mine('x', 'x.s'), isa: 'another' }));
    local.setItem(LAYOUT, JSON.stringify({ left: { tabs: ['x'], front: 'x' } }));
    const { docs } = tab();
    expect(tabs(docs)).toEqual(['x.s']);
    docs.close('x');
    expect(front(docs)).toMatchObject({ isa: isaOf().id, source: EMPTY });
  });

  it('takes a layout only as far as it is there', () => {
    local.setItem(`${DOC}x`, JSON.stringify(mine('x', 'x.s')));
    for (const [layout, expected] of [
      ['{', [EXAMPLES[0].file]], ['[]', [EXAMPLES[0].file]], [{ left: { tabs: ['gone'], front: 'gone' } }, [EXAMPLES[0].file]],
      [{ left: { tabs: ['gone', 'x', 'x', 7], front: 'gone' } }, ['x.s']],
      [{ left: { tabs: ['u', 'x'], front: 'u' }, unchanged: [{ id: 'u', name: 'u.s', isa: isaOf().id, origin: { kind: 'example', id: 'no longer there' } }] }, ['x.s']],
      [{ left: { tabs: ['u', 'x'], front: 'u' }, unchanged: [{ id: 'u', name: 'u.s', isa: 'another', origin: { kind: 'new' } }] }, ['x.s']],
      [{ left: { tabs: ['x'], front: 'x' }, unchanged: [{ id: 'x', name: 'y.s', origin: { kind: 'new' } }] }, ['x.s']], // stored by another browser tab
    ] as const) {
      local.setItem(LAYOUT, typeof layout === 'string' ? layout : JSON.stringify(layout));
      const { docs } = tab();
      expect(tabs(docs), JSON.stringify(layout)).toEqual(expected);
      expect(docs.layout).toMatchObject({ right: { tabs: [], front: null }, active: 'left' });
    }
  });

  it('keeps the other side of the page', () => {
    for (const id of ['x', 'y']) local.setItem(DOC + id, JSON.stringify(mine(id, `${id}.s`)));
    local.setItem(LAYOUT, JSON.stringify({ left: { tabs: ['x'], front: 'x' }, right: { tabs: ['y'], front: 'y', width: 3 }, active: 'right', unchanged: [], zoom: 2 }));
    const { docs } = tab();
    expect(docs.layout).toMatchObject({ right: { tabs: ['y'], front: 'y', width: 3 }, active: 'right', zoom: 2 });
    docs.openNew();
    expect(docs.layout.active).toBe('left');
    docs.show('y');
    expect(docs.layout).toMatchObject({ active: 'right', right: { tabs: ['y'] } });
    docs.close('y');
    expect(docs.layout).toMatchObject({ active: 'left', right: { tabs: [], front: null, width: 3 }, zoom: 2 });
  });
});

describe('a storage that takes nothing', () => {
  it('leaves the programs in memory, and says so', () => {
    for (const why of ['full', 'refused'] as const) {
      local = new FakeStorage();
      const { docs } = tab();
      if (why === 'full') local.room = local.used; else local.refuses = true;
      const { id, saved } = docs.add(mine('a long text'.repeat(50)));
      expect(saved).toBe(why);
      docs.close(id);
      expect(docs.list()).toMatchObject([{ id, name: 'mine.s' }]);
      expect(docs.unsaved()).toEqual([{ id, name: 'mine.s', why }]);
      expect(docs.edit(id, 'x'.repeat(600))).toEqual({ id, saved: why });
      local.room = Infinity;
      local.refuses = false;
      expect(docs.saveUnsaved()).toEqual([{ was: id, id, saved: 'saved' }]);
      expect(docs.unsaved()).toEqual([]);
      expect(json(DOC + id).source).toBe('x'.repeat(600));
    }
  });

  it('works without any storage', () => {
    const docs = openDocuments(null, null), id = docs.layout.left.front;
    expect(docs.edit(id, 'mine')).toEqual({ id, saved: 'refused' });
    docs.openNew();
    expect(docs.get(id)!.source).toBe('mine');
    vi.stubGlobal('localStorage', undefined);
    expect(front(openDocuments()).source).toBe(EXAMPLES[0].source);
  });

  it('does not lose a draft that is opened again under its id', () => {
    const { docs } = tab();
    local.refuses = true;
    docs.add(mine('start'), 'c1');
    docs.edit('c1', 'my work');
    const again = docs.add(mine('start'), 'c1');
    expect(again.id).not.toBe('c1');
    expect(docs.get('c1')!.source).toBe('my work');
    expect(docs.list().map((d) => d.source).sort()).toEqual(['my work', 'start']);
  });

  it('keeps the versions if a program does not fit without them either', () => {
    const { docs } = tab(), { id } = docs.add(mine());
    for (const s of ['a', 'b', 'c']) docs.addVersion(id, 'run', s.repeat(100));
    const before = docs.versions(id);
    local.room = local.used;
    expect(docs.edit(id, 'x'.repeat(5000))).toMatchObject({ saved: 'full' });
    expect(docs.versions(id)).toEqual(before);
  });

  it('stores what was waiting after another program is deleted', () => {
    const { docs } = tab(), big = docs.add(mine('b'.repeat(2000), 'big.s'));
    local.room = local.used + 300;
    const { id, saved } = docs.add(mine('m'.repeat(1000)));
    expect(saved).toBe('full');
    docs.remove(big.id);
    expect(docs.saveUnsaved()).toEqual([{ was: id, id, saved: 'saved' }]);
    expect(json(DOC + id).source).toHaveLength(1000);
  });

  it('gives up old versions before a program: those of the program that rested longest first', () => {
    vi.useFakeTimers({ now: 1000 });
    const { docs } = tab();
    const [old, recent] = ['old.s', 'recent.s'].map((name) => { vi.advanceTimersByTime(10); return docs.add(mine(name, name)).id; });
    for (const id of [recent, old]) {
      docs.addVersion(id, 'opened', `${'o'.repeat(500)}`);
      for (let i = 0; i < 3; i++) docs.addVersion(id, 'run', `${i}`.repeat(500));
    }
    local.room = local.used;
    expect(docs.edit(recent, 'r'.repeat(900))).toMatchObject({ saved: 'saved' });
    expect(docs.versions(old).map((v) => v.source[0])).toEqual(['o', '2']);
    expect(docs.versions(recent)).toHaveLength(4);
    expect(docs.edit(recent, 'r'.repeat(5000))).toMatchObject({ saved: 'full' });
    vi.useRealTimers();
  });
});

describe('two browser tabs', () => {
  it('start with the same programs, but not with the one of a link', () => {
    const a = tab();
    a.docs.add(mine());
    const b = tab();
    expect(tabs(b.docs)).toEqual(tabs(a.docs));
    const linked = b.docs.openAlone(EXAMPLES[3].id)!;
    expect(tabs(b.docs)).toEqual([EXAMPLES[3].file]);
    expect(b.docs.openAlone(EXAMPLES[3].id)).toBe(linked);
    expect(tabs(b.reload())).toEqual([EXAMPLES[3].file]);
    expect(b.docs.openAlone('nothing')).toBeNull();
    expect(tabs(tab().docs)).toEqual(tabs(a.docs));
    b.docs.edit(b.docs.layout.left.front, 'changed');
    expect(tabs(tab().docs)).toEqual([EXAMPLES[3].file]);
    expect(tab().docs.list()).toHaveLength(2);
  });

  it('never overwrite each other', () => {
    const a = tab(), { id } = a.docs.add({ ...mine(), origin: { kind: 'challenge', id: 'x' } }), b = tab();
    expect(front(b.docs).source).toBe('mine');
    a.docs.edit(id, 'by a', [1]);
    expect(b.docs.get(id)!.source).toBe('mine'); // what this tab shows
    const copy = b.docs.edit(id, 'by b')!;
    expect(copy).toMatchObject({ saved: 'changed-elsewhere' });
    expect(front(b.docs)).toMatchObject({ id: copy.id, name: 'mine-2.s', source: 'by b', origin: { kind: 'challenge', id: 'x' } });
    expect(tabs(b.docs)).toEqual([EXAMPLES[0].file, 'mine-2.s', 'mine.s']);
    expect(b.docs.get(id)).toMatchObject({ source: 'by a', origin: { kind: 'challenge', id: 'x' } });
    expect(b.docs.edit(copy.id, 'by b again')).toEqual({ id: copy.id, saved: 'saved' });
    expect(a.docs.edit(id, 'by a again')).toEqual({ id, saved: 'saved' });
  });

  it('can both change the example that they started with', () => {
    const a = tab();
    a.docs.openNew();
    const b = tab(), [inA, inB] = [a, b].map((t) => t.docs.layout.left.front);
    a.docs.edit(inA, 'by a');
    expect(b.docs.show(inA)).toBe(true); // from the list
    expect(front(b.docs).source).toBe('by a');
    expect(b.docs.get(inB)!.source).toBe(EMPTY);
    expect(b.docs.edit(inB, 'by b')).toEqual({ id: inB, saved: 'saved' });
    expect(storedDocs().map((d) => [d.name, d.source]).sort()).toEqual([['untitled-2.s', 'by b'], ['untitled.s', 'by a']]);
  });

  it('keep on the screen what the other one deletes, and store it with the next change', () => {
    const a = tab(), { id } = a.docs.add(mine()), b = tab();
    expect(b.docs.get(id)).not.toBeNull();
    const removed = a.docs.remove(id)!;
    a.docs.add(mine('new one'));
    expect(b.docs.get(id)!.source).toBe('mine');
    expect(b.docs.edit(id, 'by b')).toEqual({ id, saved: 'saved' });
    expect(json(DOC + id).name).toBe('mine-2.s');
    const back = a.docs.restore(removed);
    expect(back.id).not.toBe(id);
    expect(a.docs.get(back.id)!.source).toBe('mine');
    expect(json(DOC + id).source).toBe('by b');
  });

  it('do not delete a text of the other one that was never shown here', () => {
    const a = tab(), { id } = a.docs.add(mine()), b = tab();
    expect(b.docs.get(id)).not.toBeNull();
    local.room = local.used;
    expect(b.docs.edit(id, 'x'.repeat(500))).toMatchObject({ saved: 'full' });
    a.docs.edit(id, 'by a');
    expect(b.docs.remove(id)).toMatchObject({ doc: { source: 'x'.repeat(500) } });
    expect(json(DOC + id).source).toBe('by a');

    local.room = Infinity;
    b.docs.show(id);
    expect(front(b.docs).source).toBe('by a');
    a.docs.edit(id, 'by a again');
    expect(b.docs.remove(id)).toBeNull(); // only closed
    expect(json(DOC + id).source).toBe('by a again');
    expect(b.docs.remove(id)).toMatchObject({ doc: { source: 'by a again' } }); // from the list, which shows the new one
  });

  it('do not take a name that the other one has given meanwhile', () => {
    const a = tab(), p = a.docs.add(mine('p', 'p.s')).id, q = a.docs.add(mine('q', 'q.s')).id, b = tab();
    const room = local.room = local.used;
    expect(a.docs.rename(p, 'a_long_name.s')).toMatchObject({ saved: 'full' });
    local.room = Infinity;
    b.docs.rename(q, 'a_long_name.s');
    expect(room).toBeLessThan(local.used);
    expect(a.docs.saveUnsaved()).toEqual([{ was: p, id: p, saved: 'saved' }]);
    expect(storedDocs().map((d) => d.name).sort()).toEqual(['a_long_name-2.s', 'a_long_name.s']);
  });
});

describe('the programs of earlier releases', () => {
  const old = (source: string, more = {}) => JSON.stringify({ fileName: 'mine.s', source, exampleId: null, breakpoints: [2], ...more });

  it('open as documents, the draft in front, and only once', () => {
    local.setItem(REPLACED, old('replaced', { exampleId: EXAMPLES[1].id, fileName: EXAMPLES[1].file }));
    local.setItem(DRAFT, old('draft\r\n'));
    const t = tab();
    expect(tabs(t.docs)).toEqual([EXAMPLES[1].file, 'mine.s']);
    expect(front(t.docs)).toMatchObject({ source: 'draft\n', breakpoints: [2], origin: { kind: 'new' } });
    expect(t.docs.list().find((d) => d.source === 'replaced')!.origin).toEqual({ kind: 'example', id: EXAMPLES[1].id });
    expect(local.getItem(DRAFT)).toBe(old('draft\r\n')); // for a site that goes back
    t.docs.edit(t.docs.layout.left.front, 'changed since');
    expect(t.reload().list()).toHaveLength(2);
    expect(tab().docs.list()).toHaveLength(2);
    local.setItem(DRAFT, old('written by an old page'));
    expect(front(t.reload()).source).toBe('written by an old page');
    expect(t.docs.list()).toHaveLength(3);
  });

  it('open the example or the empty program that was not changed', () => {
    local.setItem(DRAFT, old(EXAMPLES[2].source, { exampleId: EXAMPLES[2].id, fileName: EXAMPLES[2].file }));
    const { docs } = tab();
    expect(tabs(docs)).toEqual([EXAMPLES[2].file]);
    expect(front(docs).breakpoints).toEqual([2]);
    local.clear();
    local.setItem(DRAFT, old(EXAMPLES[0].source, { exampleId: EXAMPLES[0].id })); // the one that is open at first
    expect(front(tab().docs)).toMatchObject({ source: EXAMPLES[0].source, breakpoints: [2] });
    local.clear();
    local.setItem(DRAFT, old(EMPTY, { fileName: 'untitled.s' }));
    expect(tabs(tab().docs)).toEqual(['untitled.s']);
    expect(storedDocs()).toEqual([]);
  });

  it('do nothing if they cannot be read or are empty', () => {
    for (const raw of ['{"source": ', '5', 'null', '{"fileName": "mine.s"}', old(' \n'), '']) {
      local.clear();
      local.setItem(DRAFT, raw);
      expect(tabs(tab().docs), raw).toEqual([EXAMPLES[0].file]);
    }
  });

  it('are not lost or doubled if this is interrupted, at whatever point', () => {
    for (let writes = 0; writes < 12; writes++) {
      local.clear();
      local.setItem(REPLACED, old('replaced', { fileName: 'replaced.s' }));
      local.setItem(DRAFT, old('draft'));
      let left = writes;
      const set = local.setItem;
      local.setItem = (k, v) => { if (!left--) throw new Error('the page is gone'); if (left >= 0) set.call(local, k, v); };
      tab();
      local.setItem = set;
      const { docs } = tab();
      expect(docs.list().map((d) => d.source).sort(), `${writes} writes`).toEqual(['draft', 'replaced']);
      expect(tab().docs.list()).toHaveLength(2);
    }
  });

  it('are taken over later if there is no room now', () => {
    local.setItem(DRAFT, old('d'.repeat(500)));
    local.room = local.used + 200;
    const t = tab();
    expect(front(t.docs).source).toBe('d'.repeat(500));
    expect(t.docs.unsaved()).toHaveLength(1);
    local.room = Infinity;
    expect(front(t.reload()).source).toBe('d'.repeat(500));
    expect(t.docs.unsaved()).toEqual([]);
  });

  it('are not taken over again when there was no room at first', () => {
    for (const end of ['edit', 'remove'] as const) {
      local = new FakeStorage();
      local.setItem(DRAFT, old('d'.repeat(500)));
      local.room = local.used + 200;
      const t = tab(), { id } = front(t.docs);
      local.room = Infinity;
      if (end === 'edit') t.docs.edit(id, 'edited'); else t.docs.remove(id);
      expect(t.reload().list().map((d) => d.source)).toEqual(end === 'edit' ? ['edited'] : []);
    }
  });

  it('are gone with the document that was made from them', () => {
    local.setItem(REPLACED, old('replaced'));
    local.setItem(DRAFT, old('draft'));
    const t = tab(), { id } = front(t.docs);
    t.docs.edit(id, 'changed since');
    t.docs.remove(id);
    expect(local.getItem(DRAFT)).toBeNull();
    expect(local.getItem(REPLACED)).not.toBeNull();
    local.removeItem(IMPORTED); // as if it could not be written
    const replaced = t.docs.list().find((d) => d.source === 'replaced')!;
    t.docs.remove(replaced.id);
    expect(t.reload().list()).toEqual([]);
  });
});

describe('versions', () => {
  const at = (docs: Documents, id: string) => docs.versions(id).map((v) => v.source);

  it('leave out a text that is the newest already, and programs without a document', () => {
    const { docs } = tab(), { id } = docs.add(mine());
    for (const s of ['a', 'a', 'b', 'a']) docs.addVersion(id, 'run', s);
    expect(at(docs, id)).toEqual(['a', 'b', 'a']);
    docs.addVersion(docs.openNew(), 'run', 'x');
    expect([...local.entries.keys()].filter((k) => k.startsWith(VERSIONS))).toEqual([VERSIONS + id]);
    local.setItem(VERSIONS + id, '[{"at": 1, "why": "run", "source": "a"}, 5, {"at": 2}]');
    expect(at(docs, id)).toEqual(['a']);
    local.setItem(VERSIONS + id, '{');
    expect(at(docs, id)).toEqual([]);
  });

  it('are twenty at most: the first, the newest five, and of the others those that stand apart', () => {
    vi.useFakeTimers({ now: 0 });
    const { docs } = tab(), { id } = docs.add(mine());
    docs.addVersion(id, 'opened', 'opened');
    for (let day = 0; day < 10; day++) for (let run = 0; run < 20; run++) {
      vi.advanceTimersByTime(run ? 60_000 : 86_400_000);
      docs.addVersion(id, 'run', `${day}:${run}`);
      if (day === 0 && run === 3) docs.addVersion(id, 'replaced', 'replaced');
    }
    const kept = at(docs, id);
    expect(kept).toHaveLength(20);
    expect(kept[0]).toBe('opened');
    expect(kept).toContain('replaced');
    expect(kept.slice(-5)).toEqual([15, 16, 17, 18, 19].map((run) => `9:${run}`));
    for (let day = 0; day < 10; day++) expect(kept).toContain(`${day}:0`);
    vi.useRealTimers();
  });

  it('take a million characters together at most', () => {
    const { docs } = tab(), ids = ['a', 'b', 'c'].map((s) => docs.add(mine(s, `${s}.s`)).id);
    for (const id of ids) for (let i = 0; i < 4; i++) docs.addVersion(id, 'run', `${i}`.repeat(100_000));
    const size = () => [...local.entries].filter(([k]) => k.startsWith(VERSIONS)).reduce((n, [, v]) => n + v.length, 0);
    expect(size()).toBeLessThanOrEqual(1_000_000);
    expect(size()).toBeGreaterThan(800_000);
    expect(docs.versions(ids[2])).toHaveLength(4);
    expect((docs.versions(ids[0]).at(-1) as Version).source[0]).toBe('3');
    for (let i = 0; i < 9; i++) docs.addVersion(ids[1], 'run', `${i}`.repeat(200_000)); // one large program
    expect(docs.versions(ids[1]).map((v) => v.source[0])).toEqual(['7', '8']);
    expect(docs.versions(ids[2])).toHaveLength(4);
  });
});

describe('a challenge', () => {
  const work = (source: string, more = {}) => ({ version: 1, source, costs: { instructions: 2, cycles: 6, stalls: 0 }, ...more });

  it('opens beside the other programs with what it starts with, and is stored with the first change', () => {
    const t = tab();
    t.docs.add(mine());
    expect(t.docs.openChallenge(C)).toBe(MINE);
    expect(tabs(t.docs)).toEqual([EXAMPLES[0].file, 'mine.s', `${TASK.id}.s`]);
    expect(front(t.docs)).toMatchObject({ id: MINE, source: STARTER, isa: TASK.isa, origin: { kind: 'challenge', id: C } });
    expect(t.docs.isUnchanged(MINE)).toBe(true);
    expect(storedDocs()).toHaveLength(1);
    expect(front(t.reload())).toMatchObject({ id: MINE, source: STARTER });
    expect(front(tab().docs).id).toBe(MINE);

    expect(t.docs.edit(MINE, 'my answer')).toEqual({ id: MINE, saved: 'saved' });
    expect(t.docs.versions(MINE)).toMatchObject([{ why: 'opened', source: STARTER }]);
    t.docs.close(MINE);
    expect(t.docs.openChallenge(C)).toBe(MINE);
    expect(front(t.docs).source).toBe('my answer');
    expect(t.docs.openChallenge(`${OTHER.isa}/${OTHER.id}`)).not.toBe(MINE);
  });

  it('is one tab, also under another name', () => {
    const { docs } = tab();
    docs.openChallenge(C);
    docs.rename(MINE, 'answer.s');
    docs.openNew();
    expect(docs.openChallenge(C)).toBe(MINE);
    expect(tabs(docs)).toEqual([EXAMPLES[0].file, 'answer.s', 'untitled.s']);
  });

  it('does not open if this page does not have it, but its draft stays a program', () => {
    const t = tab();
    for (const id of ['mips32/gone', TASK.id, '', 'another/x']) expect(t.docs.openChallenge(id)).toBeNull();
    local.setItem(LAYOUT, JSON.stringify({ left: { tabs: ['challenge/mips32/gone', 'challenge/mips32/left'], front: 'challenge/mips32/gone' }, unchanged: [
      { id: 'challenge/mips32/gone', name: 'gone.s', origin: { kind: 'challenge', id: 'mips32/gone' } }] }));
    local.setItem(`${DOC}challenge/mips32/left`, JSON.stringify({ ...mine('mine', 'left.s'), origin: { kind: 'challenge', id: 'mips32/left' } }));
    expect(tabs(tab().docs)).toEqual(['left.s']);
  });

  it('is the same draft in two browser tabs, as soon as the other one is looked at', () => {
    const a = tab();
    a.docs.openChallenge(C);
    const b = tab();
    a.docs.edit(MINE, 'by a');
    expect(front(b.docs).source).toBe(STARTER);
    expect(b.docs.catchUp()).toEqual([MINE]);
    expect(front(b.docs)).toMatchObject({ id: MINE, source: 'by a' });
    expect(b.docs.isUnchanged(MINE)).toBe(false);
    expect(b.docs.edit(MINE, 'by b')).toEqual({ id: MINE, saved: 'saved' });
  });

  it('is found in each of two drafts after a conflict', () => {
    const a = tab();
    a.docs.openChallenge(C);
    const b = tab();
    a.docs.edit(MINE, 'by a');
    const copy = b.docs.edit(MINE, 'by b')!;
    expect(copy.saved).toBe('changed-elsewhere');
    expect(front(b.docs)).toMatchObject({ id: copy.id, name: `${TASK.id}-2.s`, source: 'by b', origin: { kind: 'challenge', id: C } });
    expect(b.docs.openChallenge(C)).toBe(MINE);
    expect(front(b.docs).source).toBe('by a');
    b.docs.remove(MINE);
    expect(b.docs.openChallenge(C)).toBe(copy.id);
    expect(tab().docs.openChallenge(C)).toBe(copy.id);
  });

  it('gets another id for its draft if that entry cannot be read, and is found again', () => {
    local.setItem(DOC + MINE, '{"source": ');
    const t = tab();
    expect(t.docs.openChallenge(C)).toBe(MINE);
    const { id } = t.docs.edit(MINE, 'my answer')!;
    expect(id).not.toBe(MINE);
    expect(tabs(t.docs)).toEqual([EXAMPLES[0].file, `${TASK.id}.s`]);
    expect(t.reload().openChallenge(C)).toBe(id);
    expect(front(t.docs).source).toBe('my answer');
    expect(local.getItem(DOC + MINE)).toBe('{"source": ');
  });

  it('gets its deleted draft back, whatever is open by then', () => {
    const { docs } = tab();
    const begin = () => { docs.openChallenge(C); docs.edit(MINE, 'deleted'); return docs.remove(MINE)!; };
    // Nothing
    expect(docs.restore(begin())).toEqual({ id: MINE, saved: 'saved' });
    expect(tabs(docs)).toEqual([EXAMPLES[0].file]);
    // The challenge as it starts: that is the draft now
    let removed = begin();
    docs.openChallenge(C);
    expect(docs.restore(removed)).toEqual({ id: MINE, saved: 'saved' });
    expect(front(docs)).toMatchObject({ id: MINE, source: 'deleted' });
    expect(docs.isUnchanged(MINE)).toBe(false);
    // A new draft: that one stays where it is
    removed = begin();
    docs.openChallenge(C);
    docs.edit(MINE, 'begun anew');
    const before = docs.layout, back = docs.restore(removed);
    expect(back.id).not.toBe(MINE);
    expect(docs.layout).toEqual(before);
    expect(front(docs).source).toBe('begun anew');
    expect(docs.get(back.id)).toMatchObject({ source: 'deleted', name: `${TASK.id}-2.s`, origin: { kind: 'challenge', id: C } });
  });

  it('is solved with the program, its version and its costs, and keeps what this page does not know', () => {
    const { docs } = tab();
    docs.openChallenge(C);
    docs.edit(MINE, 'my answer');
    expect(docs.solved()).toEqual({});
    local.setItem(SOLVED, JSON.stringify({ steps: [1], solved: false }));
    expect(docs.solved()).toEqual({});
    expect(docs.solve(C, work('my answer'), docs.era())).toBe('saved');
    expect(json(SOLVED)).toEqual({ steps: [1], solved: true, ...work('my answer') });
    expect(docs.solved()).toEqual({ [C]: work('my answer') });
    docs.solve(C, work('better', { version: 2 }), docs.era());
    expect(docs.solved()[C]).toEqual(work('better', { version: 2 }));
    docs.solve(C, work('by an old page'), docs.era());
    expect(docs.solved()[C]).toEqual(work('better', { version: 2 }));
    expect(isProgramKey(SOLVED)).toBe(true);
  });

  it('counts as solved without what cannot be read', () => {
    const { docs } = tab();
    for (const [raw, expected] of [
      ['{', undefined], ['5', undefined], ['{"solved": 1}', undefined], ['{"solved": true}', {}],
      ['{"solved": true, "version": "2", "source": 5, "costs": {"cycles": 1}}', {}], ['{"solved": true, "version": 2}', { version: 2 }],
    ] as const) {
      local.setItem(SOLVED, raw);
      expect(docs.solved()[C], raw).toEqual(expected);
    }
    local.setItem(SOLVED, '{');
    docs.openChallenge(C);
    docs.edit(MINE, 'my answer');
    docs.solve(C, work('my answer'), docs.era());
    expect(json(SOLVED)).toEqual({ solved: true, ...work('my answer') });
  });

  it('stays solved without its draft, whose text is gone until it is brought back', () => {
    const { docs } = tab(), { version, costs } = work('');
    docs.openChallenge(C);
    docs.edit(MINE, 'solution');
    docs.solve(C, work('solution'), docs.era());
    docs.edit(MINE, 'changed since');
    const removed = docs.remove(MINE)!;
    expect(docs.solved()).toEqual({ [C]: { version, costs } });
    expect([...local.entries.values()].join()).not.toMatch(/solution|changed since/);
    docs.restore(removed);
    expect(docs.solved()).toEqual({ [C]: work('solution') });

    // Solved anew before the first one comes back
    const first = docs.remove(MINE)!;
    docs.openChallenge(C);
    docs.edit(MINE, 'second');
    docs.solve(C, work('second'), docs.era());
    docs.restore(first);
    expect(docs.solved()[C].source).toBe('second');
  });

  it('keeps its solution when only the other one of two drafts is deleted', () => {
    const a = tab();
    a.docs.openChallenge(C);
    const b = tab();
    a.docs.edit(MINE, 'solution');
    const { id } = b.docs.edit(MINE, 'by b')!;
    a.docs.solve(C, work('solution'), a.docs.era());
    b.docs.restore(b.docs.remove(id)!);
    b.docs.remove(id);
    expect(a.docs.solved()[C].source).toBe('solution');
    b.docs.openChallenge(C);
    b.docs.restore(b.docs.remove(MINE)!);
    expect(a.docs.solved()[C].source).toBe('solution');
    b.docs.remove(MINE);
    expect(a.docs.solved()[C]).not.toHaveProperty('source');
  });

  it('starts again in its tab, and its draft comes back', () => {
    const { docs } = tab();
    docs.openChallenge(C);
    const other = docs.add(mine()).id;
    docs.show(MINE);
    expect(docs.startAgain(MINE)).toBeNull(); // it is at its start
    expect(docs.startAgain(other)).toBeNull(); // not for a challenge
    docs.edit(MINE, 'solution', [1]);
    docs.solve(C, work('solution'), docs.era());
    const before = docs.layout, removed = docs.startAgain(MINE)!;
    expect(docs.layout.left).toEqual(before.left);
    expect(front(docs)).toMatchObject({ id: MINE, source: STARTER, breakpoints: [] });
    expect(docs.isUnchanged(MINE)).toBe(true);
    expect(docs.solved()[C]).not.toHaveProperty('source');
    expect(local.getItem(DOC + MINE)).toBeNull();
    expect(tab().docs.openChallenge(C)).toBe(MINE);
    expect(docs.restore(removed)).toEqual({ id: MINE, saved: 'saved' });
    expect(docs.layout.left).toEqual(before.left);
    expect(front(docs)).toMatchObject({ source: 'solution', breakpoints: [1] });
    expect(docs.solved()[C].source).toBe('solution');
  });

  it('does not start again over what another browser tab has written', () => {
    const a = tab();
    a.docs.openChallenge(C);
    a.docs.edit(MINE, 'by a');
    const b = tab();
    b.docs.openChallenge(C);
    b.docs.edit(MINE, 'by b');
    expect(a.docs.startAgain(MINE)).toBeNull();
    expect(json(DOC + MINE).source).toBe('by b');
    expect(front(a.docs)).toMatchObject({ id: MINE, source: 'by b' });

    // Nor while its own last text waits for room
    const key = DOC + MINE;
    a.docs.edit(MINE, 'by a again');
    local.removeItem(VERSIONS + MINE); // which would make room
    local.room = local.used;
    a.docs.edit(MINE, 'by a, too long for the room that is left'.repeat(20));
    expect(a.docs.unsaved()).toHaveLength(1);
    local.room = Infinity;
    local.setItem(key, JSON.stringify({ ...json(key), source: 'by b again', rev: 'of b' }));
    expect(a.docs.startAgain(MINE)).toBeNull();
    expect(front(a.docs).source).toContain('too long');
    expect(json(key).source).toBe('by b again');
  });

  it('is solved without the text of a draft that was deleted during the check', () => {
    const { docs } = tab();
    docs.openChallenge(C);
    docs.edit(MINE, 'my answer');
    const since = docs.era();
    docs.remove(MINE);
    expect(docs.solve(C, work('my answer'), since)).toBe('saved');
    expect(docs.solved()[C]).not.toHaveProperty('source');
    expect(local.getItem(SOLVED)).not.toContain('my answer');
  });

  it('is not solved any more when all is deleted, here or in another browser tab', () => {
    for (const who of ['a', 'b'] as const) for (const looked of [true, false]) {
      local.clear();
      const both = { a: tab(), b: tab() }, { docs } = both.a;
      docs.openChallenge(C);
      docs.edit(MINE, 'my answer');
      docs.solve(C, work('my answer'), docs.era());
      const since = docs.era();
      both[who].docs.removeAll();
      if (looked) docs.clearedElsewhere();
      expect(docs.solve(C, work('my answer'), since)).toBeNull();
      expect(docs.solved()).toEqual({});
      expect([...local.entries.keys()]).not.toContain(SOLVED);
      docs.clearedElsewhere();
      docs.openChallenge(C);
      expect(front(docs).source).toBe(STARTER);
      docs.edit(MINE, 'again');
      expect(docs.solve(C, work('again'), docs.era())).toBe('saved');
    }
  });

  it('is worth more than earlier versions, and is known to this page if there is no room', () => {
    const { docs } = tab();
    docs.openChallenge(C);
    docs.edit(MINE, 'my answer');
    for (let i = 0; i < 3; i++) docs.addVersion(MINE, 'run', `${i}`.repeat(200));
    local.room = local.used;
    expect(docs.solve(C, work('my answer'), docs.era())).toBe('saved');
    expect(docs.versions(MINE).length).toBeLessThan(4);

    local.removeItem(SOLVED);
    local.removeItem(VERSIONS + MINE);
    local.room = local.used;
    expect(docs.solve(C, work('my answer'), docs.era())).toBe('full');
    expect(docs.solved()).toEqual({ [C]: work('my answer') });
    local.room = Infinity;
    expect(docs.saveUnsaved()).toEqual([]);
    expect(json(SOLVED)).toEqual({ solved: true, ...work('my answer') });

    const none = openDocuments(null, null);
    none.openChallenge(C);
    none.edit(MINE, 'my answer');
    expect(none.solve(C, work('my answer'), none.era())).toBe('refused');
    expect(none.solved()).toEqual({ [C]: work('my answer') });
    none.remove(MINE);
    expect(none.solved()[C]).not.toHaveProperty('source');
    const since = none.era();
    none.removeAll();
    expect(none.solved()).toEqual({});
    expect(none.solve(C, work('my answer'), since)).toBeNull();
  });
});

describe('a program from a file', () => {
  it('opens beside the others, and once only', () => {
    const { docs } = tab(), id = docs.openFile('mine.s', 'text', null);
    expect(docs.get(id)).toMatchObject({ name: 'mine.s', source: 'text', origin: { kind: 'file' } });
    docs.close(id);
    expect(docs.openFile('mine.s', 'text', null)).toBe(id);
    expect(docs.layout.left.front).toBe(id);
    const other = docs.openFile('mine.s', 'another text', null);
    expect(docs.get(other)!.name).toBe('mine-2.s');
    expect(docs.get(id)!.source).toBe('text');
  });

  it('is the draft for its challenge, also where that is open as it starts', () => {
    for (const open of [false, true]) {
      local = new FakeStorage();
      const { docs } = tab();
      if (open) docs.openChallenge(C);
      expect(docs.openFile('from-home.s', 'my answer', C)).toBe(MINE);
      expect(docs.get(MINE)).toMatchObject({ name: 'from-home.s', source: 'my answer', isa: TASK.isa, origin: { kind: 'challenge', id: C } });
      expect(docs.layout.left.tabs.filter((t) => t === MINE)).toHaveLength(1);
      expect(docs.openChallenge(C)).toBe(MINE);
    }
  });

  it('does not take the place of another draft', () => {
    const { docs } = tab();
    docs.openChallenge(C);
    docs.edit(MINE, 'what I have here');
    const id = docs.openFile(`${TASK.id}.s`, 'what I had at home', C);
    expect(id).not.toBe(MINE);
    expect(docs.get(id)).toMatchObject({ name: `${TASK.id}-2.s`, origin: { kind: 'challenge', id: C } });
    expect(docs.get(MINE)!.source).toBe('what I have here');
    for (const end of ['', '\n']) expect(docs.openFile('again.s', `what I have here${end}`, C)).toBe(MINE);
  });
});

describe('a challenge from a file', () => {
  const NAME = 'mips32/week-3', START = `challenge/${NAME}`, KEY = `opcodile.challenge.v1.${NAME}`;
  const spec = (patch: Partial<ChallengeSpec> = {}): ChallengeSpec => {
    const { solution: _, ...rest } = TASK;
    return { ...rest, id: 'week-3', title: 'Week 3', ...patch };
  };
  const file = (patch: Partial<ChallengeSpec> = {}, starter = 'begin') => ({ spec: spec(patch), timing: null, starter });
  const work = (source: string) => ({ version: 1, source, costs: { instructions: 1, cycles: 5, stalls: 0 } });

  it('is there when the page is opened again, with its start and its draft', () => {
    const t = tab();
    expect(t.docs.openChallenge(NAME)).toBeNull();
    expect(t.docs.keepChallenge(file())).toEqual({ before: null, changed: false, saved: 'saved' });
    expect(t.docs.openChallenge(NAME)).toBe(START);
    expect(front(t.docs)).toMatchObject({ name: 'week-3.s', source: 'begin', origin: { kind: 'challenge', id: NAME } });
    expect(t.docs.list()).toEqual([]);
    expect(front(t.reload())).toMatchObject({ id: START, source: 'begin' });
    expect(t.docs.fromFiles()).toEqual([{ ...file(), costs: [], solutions: [] }]);
    t.docs.edit(START, 'mine');
    expect(front(t.reload()).source).toBe('mine');
    expect(t.docs.startAgain(START)).not.toBeNull();
    expect(front(t.docs).source).toBe('begin');
  });

  it('keeps what the learner did when another version takes its place, and when it is removed', () => {
    const { docs } = tab();
    docs.keepChallenge(file());
    docs.openChallenge(NAME);
    docs.edit(START, 'mine');
    docs.solve(NAME, work('mine'), docs.era());
    expect(docs.keepChallenge(file())).toMatchObject({ changed: false });
    expect(docs.keepChallenge(file({ version: 2 }, 'begin anew'))).toMatchObject({ before: { spec: { version: 1 } }, changed: true, saved: 'saved' });
    expect(docs.solved()).toEqual({ [NAME]: work('mine') });
    expect(docs.get(START)!.source).toBe('mine');

    docs.removeChallenge(NAME);
    expect(docs.fromFiles()).toEqual([]);
    expect(json(KEY)).not.toHaveProperty('file');
    expect(docs.get(START)).toMatchObject({ source: 'mine', origin: { kind: 'challenge', id: NAME } });
    expect(docs.openChallenge(NAME)).toBeNull();
    docs.keepChallenge(file());
    expect(docs.openChallenge(NAME)).toBe(START);
    expect(docs.solved()).toEqual({ [NAME]: work('mine') });
  });

  it('takes its start with it when it is removed, also in another browser tab', () => {
    const a = tab();
    a.docs.keepChallenge(file());
    a.docs.openChallenge(NAME);
    const b = tab();
    b.docs.openChallenge(NAME);
    expect(b.docs.refreshChallenges()).toEqual([]);
    a.docs.removeChallenge(NAME);
    expect(local.getItem(KEY)).toBeNull();
    expect(a.docs.layout.left.tabs).not.toContain(START);
    expect(b.docs.refreshChallenges()).toEqual([NAME]);
    expect(b.docs.layout.left.tabs).not.toContain(START);
    expect(b.docs.open()).not.toHaveLength(0);
    a.docs.keepChallenge(file({}, 'other'));
    expect(b.docs.refreshChallenges()).toEqual([NAME]);
    b.docs.openChallenge(NAME);
    expect(front(b.docs).source).toBe('other');
  });

  it('goes when all programs are deleted', () => {
    const a = tab(), b = tab();
    a.docs.keepChallenge(file());
    b.docs.refreshChallenges();
    b.docs.removeAll();
    expect(a.docs.clearedElsewhere()).toBe(true);
    for (const { docs } of [a, b, tab()]) expect(docs.fromFiles()).toEqual([]);
  });

  it('is known to this page if the browser does not take it, and is stored when there is room', () => {
    const { docs } = tab();
    local.room = local.used;
    expect(docs.keepChallenge(file())).toMatchObject({ saved: 'full' });
    expect(docs.refreshChallenges()).toEqual([]);
    expect(docs.openChallenge(NAME)).toBe(START);
    local.room = Infinity;
    docs.saveUnsaved();
    expect(tab().docs.fromFiles()).toHaveLength(1);
    const none = openDocuments(null, null);
    expect(none.keepChallenge(file())).toMatchObject({ saved: 'refused' });
    expect(none.openChallenge(NAME)).toBe(START);
    none.removeChallenge(NAME);
    expect(none.openChallenge(NAME)).toBeNull();
  });

  it('counts as not there if this page cannot read it, and what is stored stays', () => {
    const good = file();
    for (const bad of [null, 'text', { ...good, starter: 1 }, { ...good, spec: null }, { ...good, spec: spec({ id: 'week-4' }) }, { ...good, spec: spec({ isa: 'z80' }) },
      { ...good, spec: spec({ test: [] }) }, { ...good, spec: { ...good.spec, format: 2 } }]) {
      const raw = JSON.stringify({ solved: true, file: bad });
      local.setItem(KEY, raw);
      const { docs } = tab();
      expect(docs.fromFiles(), raw).toEqual([]);
      expect(docs.solved()).toEqual({ [NAME]: {} });
      expect(local.getItem(KEY)).toBe(raw);
    }
  });
});

describe('whatever happens in two browser tabs', () => {
  /** Numbers that are the same in each run of the test. */
  const numbers = (seed: number) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };

  it('the last text of every document is in some document', () => {
    for (let seed = 1; seed <= 150; seed++) {
      local = new FakeStorage();
      const next = numbers(seed * 7919), pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
      const both = [tab(), tab()], alive = new Set<string>(), log: string[] = [];
      let solved = false;
      let typed = 0;
      for (let n = 0; n < 60; n++) {
        const t = pick(both), { docs } = t, open = docs.layout.left.tabs, id = pick(open), { source, name } = docs.get(id)!;
        const what = pick(['edit', 'edit', 'edit', 'edit', 'example', 'new', 'close', 'open', 'rename', 'breakpoint', 'remove', 'restore', 'reload', 'version', 'room', 'again', 'look', 'look', 'challenge', 'challenge', 'solve']);
        log.push(`${both.indexOf(t)} ${what} ${name}`);
        switch (what) {
          case 'edit': {
            const text = `text ${++typed} ${'x'.repeat(next() * 200)}`;
            docs.edit(id, text);
            alive.delete(source); // this is the one that was changed
            alive.add(text);
            break;
          }
          case 'example': docs.openExample(pick(EXAMPLES).id); break;
          case 'look': docs.catchUp(); break;
          case 'challenge': docs.openChallenge(C); break;
          case 'solve': solved = docs.solve(C, { version: 1, source, costs: { instructions: 1, cycles: 5, stalls: 0 } }, docs.era()) === 'saved' || solved; break;
          case 'new': docs.openNew(); break;
          case 'close': docs.close(id); break;
          case 'open': { const d = pick(docs.list()); if (d) docs.show(d.id); break; }
          case 'rename': docs.rename(id, pick(['a.s', 'b.s', 'c.s'])); break;
          case 'breakpoint': docs.edit(id, source, [1 + Math.floor(next() * 9)]); break;
          case 'remove': case 'restore': {
            const removed = docs.remove(id);
            if (!removed) break;
            if (what === 'restore') docs.restore(removed); else alive.delete(source); // the text that was shown
            break;
          }
          case 'reload': if (!docs.unsaved().length) t.reload(); break; // otherwise the page asks first
          case 'version': docs.addVersion(id, 'run', source); break;
          case 'room': local.room = pick([Infinity, Infinity, local.used + 300, local.used]); break;
          case 'again': docs.saveUnsaved(); break;
        }
        const why = `seed ${seed}: ${log.join(', ')}`;
        const there = storedDocs(), texts = new Set([...there, ...both.flatMap((b) => b.docs.list())].map((d) => d.source));
        for (const text of alive) if (!texts.has(text)) expect.fail(`"${text.slice(0, 9)}" is lost. ${why}`);
        for (const b of both) if (solved && !b.docs.solved()[C]) expect.fail(`The challenge is not solved any more. ${why}`);
        const names = there.map((d) => d.name.toLowerCase());
        if (new Set(names).size !== names.length) expect.fail(`Two documents have one name. ${why}`);
        for (const b of both) {
          const { tabs: ids, front: f } = b.docs.layout.left;
          if (!ids.includes(f) || new Set(ids).size !== ids.length || ids.some((i) => !b.docs.get(i))) expect.fail(`The tabs are wrong. ${why}`);
        }
      }
    }
  });
});

describe('what the page shows', () => {
  const layout = (left: string, right: string | null, active: 'left' | 'right') => ({ left: { tabs: [left], front: left }, right: { tabs: right ? [right] : [], front: right }, active, unchanged: [] });

  it('is both sides in a wide window and the active program in a narrow one', () => {
    expect(visible(layout('a', 'b', 'right'), true)).toEqual({ shown: ['a', 'b'], active: 'b' });
    expect(visible(layout('a', 'b', 'right'), false)).toEqual({ shown: ['b'], active: 'b' });
    expect(visible(layout('a', 'b', 'left'), false)).toEqual({ shown: ['a'], active: 'a' });
    expect(visible(layout('a', 'a', 'right'), true)).toEqual({ shown: ['a'], active: 'a' });
    expect(visible(layout('a', null, 'right'), true)).toEqual({ shown: ['a'], active: 'a' });
  });

  it('moves the right side to the left if the programs there were deleted in another browser tab', () => {
    const { docs } = tab(), { id: left } = docs.add(mine('left')), { id: right } = docs.add(mine('right', 'right.s'));
    for (const front of [right, null]) {
      const t = tab();
      t.session.setItem(LAYOUT, JSON.stringify({ left: { tabs: ['gone'], front: 'gone' }, right: { tabs: [right], front }, active: 'left', unchanged: [] }));
      expect(t.reload().layout).toMatchObject({ left: { tabs: [right], front: right }, right: { tabs: [], front: null }, active: 'left' });
    }
    expect(docs.get(left)?.source).toBe('left');
  });

  it('follows another browser tab, but not over a text that waits for room', () => {
    const one = tab(), { id } = one.docs.add(mine()), two = tab();
    two.docs.get(id);
    expect(two.docs.catchUp()).toEqual([]);
    one.docs.edit(id, 'newer', [3]);
    const before = local.getItem(DOC + id);
    expect(two.docs.catchUp()).toEqual([id]);
    expect(two.docs.get(id)).toMatchObject({ source: 'newer', breakpoints: [3] });
    expect(two.docs.catchUp()).toEqual([]);
    expect(local.getItem(DOC + id)).toBe(before);
    expect(two.docs.edit(id, 'newest')).toEqual({ id, saved: 'saved' });

    local.room = local.used;
    expect(one.docs.catchUp()).toEqual([id]);
    expect(one.docs.edit(id, 'x'.repeat(300))?.saved).toBe('full');
    two.docs.edit(id, 'short');
    expect(one.docs.catchUp()).toEqual([]);
    expect(one.docs.get(id)?.source).toHaveLength(300);
  });

  it('does not hold on to a program that is only listed', () => {
    const one = tab(), { id } = one.docs.add(mine()), two = tab();
    expect(two.docs.open().map((d) => d.name)).toContain('mine.s');
    one.docs.edit(id, 'newer');
    expect(two.docs.get(id)?.source).toBe('newer');
    expect(two.docs.edit(id, 'mine')).toEqual({ id, saved: 'saved' });
  });
});
