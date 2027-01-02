import { challengeOf, isaOf } from '@/isa';
import { nameOf, type ChallengeEntry, type ChallengeSpec, type Costs } from '@/isa/challenge';
import { withLf } from './format';
import type { SimConfig } from './types';

// The programs that the browser keeps, and the rules for them. It knows nothing of React, the editor or the simulator.
//
// A document is one program with a name. It exists until it is deleted, whether or not a tab shows it. An example or an
// empty program that nobody has changed is not a document yet: the layout remembers that it is open, and the site has its text.
// The same goes for what a challenge starts with. That a challenge is solved is kept apart from its draft, and outlasts it.
// A challenge that the learner opened from a file is kept there too, as the simulator read it: the site does not have it.
//
// Above all, no text that somebody typed is lost silently. So a document that another browser tab has changed is never
// overwritten, and one that the browser does not take stays here and is reported.

/** Random, except for a document that has to be found again: the draft for a challenge, see `draftOf`. */
export type DocId = string;

/** Where a program came from. A page also meets kinds that only a later release knows. */
export type Origin =
  | { kind: 'new' }
  | { kind: 'example'; id: string }
  /** Opened from the computer. */
  | { kind: 'file' }
  /** `id` is that of `nameOf`. */
  | { kind: 'challenge'; id: string };

export interface Doc {
  id: DocId;
  /** No two stored documents have the same. */
  name: string;
  /** The id of its instruction set. */
  isa: string;
  /** Its lines end with \n, whatever they ended with before. */
  source: string;
  /** Lines. */
  breakpoints: number[];
  origin: Origin;
  /** A new random value each time it is stored, which tells a browser tab that another one was here. */
  rev: string;
  /** When it was last changed. */
  changed: number;
}

/** An example, an empty program or the start of a challenge as it came. */
export type Unchanged = Omit<Doc, 'source' | 'rev' | 'changed'>;

/** Which programs are open in this browser tab, on the two sides of the page. */
export interface Layout {
  left: { tabs: DocId[]; front: DocId };
  /** Without a document in front, the machine is there. */
  right: { tabs: DocId[]; front: DocId | null };
  /** The side whose program Run, Step and Reset act on. */
  active: 'left' | 'right';
  unchanged: Unchanged[];
}

/** The programs that the page shows, and the one of them that Run, Step and Reset act on. In a narrow window that is the only one. */
export function visible({ left, right, active }: Layout, wide: boolean): { shown: DocId[]; active: DocId } {
  const front = active === 'right' && right.front !== null ? right.front : left.front;
  return { shown: wide && right.front !== null ? [...new Set([left.front, right.front])] : [front], active: front };
}

/** An earlier text: as it was opened, as it was run, or as it was before something else took its place. */
export interface Version { at: number; why: 'opened' | 'run' | 'replaced'; source: string }

/**
 * What became of a change. `changed-elsewhere`: it is stored as a document of its own, because another browser tab has
 * changed this one. `full` and `refused`: it is only in memory, because the browser has no room or allows no storage.
 */
export type Saved = 'saved' | 'changed-elsewhere' | 'full' | 'refused';

/** A document after a change. Its id is another one if the change went into a document of its own. */
export interface Kept { id: DocId; saved: Saved }

/** What became of a document that had been waiting for room. `was` is its id until now. */
export interface Stored extends Kept { was: DocId }

/**
 * A challenge that is solved: its version then, the last program that solved it, and what that cost. A part is missing if
 * the program was deleted, or if another release wrote it otherwise.
 */
export interface Solved { version?: number; source?: string; costs?: Costs }

/** A deleted document, with all it takes to bring it back. `solution` was deleted with the draft of a solved challenge. */
export interface Removed { doc: Doc; versions: Version[]; solution?: { version?: number; source: string } }

const DOC = 'opcodile.doc.v1.';
const VERSIONS = 'opcodile.versions.v1.';
/** For each challenge, whether it is solved, and if it came from a file, what that says (`file`). Another release can keep more there. */
const CHALLENGE = 'opcodile.challenge.v1.';
const IMPORTED = 'opcodile.imported.v1';
const LAYOUT = 'opcodile.layout.v1';
/** A new random value each time all programs are deleted, which tells the other browser tabs. */
const CLEARED = 'opcodile.cleared.v1';
/** Where earlier releases kept the replaced program and the one in the editor. The last one is opened last, and so is in front. */
const BEFORE = ['mips-studio.replaced.v1', 'mips-studio.source.v1'];

/** Whether an entry of the storage is a program, a solved challenge or one from a file, or says that all were deleted; null stands for all entries, when they go together. */
export const isProgramKey = (key: string | null) => key === null || key === CLEARED || key.startsWith(DOC) || key.startsWith(CHALLENGE);

/** The id of the draft for a challenge. After a conflict of two browser tabs there can be another one, which has only the origin. */
const draftOf = (challenge: string): DocId => `challenge/${challenge}`;
const isFor = (d: Pick<Doc, 'origin'>, challenge: string) => d.origin.kind === 'challenge' && d.origin.id === challenge;

/** How many versions a document has at most, and how many of the newest are never left out. */
const MOST = 20, NEWEST = 5;
/** How many characters the versions of all documents have at most. Those of one document have half of it at most. */
const ROOM = 1_000_000;

const NEW_NAME = 'untitled.s';

type Fields = Record<string, unknown>;
const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);
const parsed = (raw: string | null): unknown => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
const text = (v: unknown, otherwise: string) => (typeof v === 'string' ? v : otherwise);
const linesIn = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n) && n > 0) : []);
const idsIn = (v: unknown): DocId[] => (Array.isArray(v) ? [...new Set(v.filter((id): id is string => typeof id === 'string'))] : []);
const originIn = (v: unknown): Origin => (isFields(v) && typeof v.kind === 'string' ? v as unknown as Origin : { kind: 'new' });
const isCosts = (v: unknown): v is Costs => isFields(v) && [v.instructions, v.cycles, v.stalls].every((n) => typeof n === 'number');
/** What an entry says of a solved challenge; null if it does not say that it is solved. */
const solvedIn = ({ solved, version, source, costs }: Fields): Solved | null => (solved !== true ? null : {
  ...(typeof version === 'number' && { version }), ...(typeof source === 'string' && { source }), ...(isCosts(costs) && { costs }),
});
/** A challenge from a file, as it is stored under its name; null if there is none, or none that this page can read. */
const fromFile = (name: string, file: unknown): ChallengeEntry | null => {
  if (!isFields(file) || !isFields(file.spec) || typeof file.starter !== 'string') return null;
  const spec = file.spec as unknown as ChallengeSpec;
  if (spec.format !== 1 || !Array.isArray(spec.test) || !spec.test.length || nameOf(spec) !== name) return null;
  try { isaOf(spec.isa); } catch { return null; }
  return { spec, timing: isFields(file.timing) ? file.timing as unknown as SimConfig : null, starter: file.starter, costs: [], solutions: [] };
};
const sameLines = (a: number[], b: number[]) => a.join() === b.join();

/** Always of the same length, so that a document does not stop fitting by chance. */
const random = () => [...crypto.getRandomValues(new Uint32Array(3))].map((n) => n.toString(36).padStart(7, '0')).join('');

/** Tells the entries of earlier releases apart. Two with the same value would cost a program, hence 53 bits and the length. */
function hashOf(s: string): string {
  let a = 3735928559, b = 1103547991;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${s.length}-${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

/** The name, or with a number if it is taken: mine.s, mine-2.s. Names that differ only in case would be one file on many computers. */
function freeName(name: string, taken: Set<string>): string {
  if (!taken.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.'), at = dot > 0 ? dot : name.length;
  for (let n = 2; ; n++) {
    const next = `${name.slice(0, at)}-${n}${name.slice(at)}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/** The text of a program that nobody has changed; null if this release does not have it. `here` finds a challenge. */
function textAsItCame({ isa: id, origin }: Pick<Doc, 'isa' | 'origin'>, here: (challenge: string) => ChallengeEntry | null): string | null {
  let isa;
  try { isa = isaOf(id); } catch { return null; }
  if (origin.kind === 'new') return isa.newFile;
  if (origin.kind === 'challenge') return here(origin.id)?.starter ?? null;
  return origin.kind === 'example' ? isa.examples.find((e) => e.id === origin.id)?.source ?? null : null;
}

/** Leaves out versions until no more than MOST are left: of those that were run, the one that came soonest after the one before it. */
function thinned(versions: Version[]): Version[] {
  const kept = [...versions];
  while (kept.length > MOST) {
    const gap = (i: number) => kept[i].at - kept[i - 1].at;
    const old = kept.map((_, i) => i).slice(1, -NEWEST), run = old.filter((i) => kept[i].why === 'run');
    kept.splice((run.length ? run : old).reduce((least, i) => (gap(i) < gap(least) ? i : least)), 1);
  }
  return kept;
}

/** Leaves out the oldest version; the text as it was opened goes last. */
function withoutOldest(versions: Version[]): Version[] {
  const oldest = Math.max(versions.findIndex((v) => v.why !== 'opened'), 0);
  return versions.filter((_, i) => i !== oldest);
}

/** A document as this browser tab has it. */
interface Held {
  doc: Doc;
  /** The `rev` of the stored document that this one goes back to; null if it was never stored. */
  base: string | null;
  /** Why its text is only here. */
  unsaved: 'full' | 'refused' | null;
}

const storageOf = (kind: 'localStorage' | 'sessionStorage'): Storage | null => {
  try { return globalThis[kind] ?? null; } catch { return null; } // forbidden
};

export type Documents = ReturnType<typeof openDocuments>;

/** The documents as one browser tab sees them: what all tabs store in `local`, and what is open here in `session`. */
export function openDocuments(local: Storage | null = storageOf('localStorage'), session: Storage | null = storageOf('sessionStorage')) {
  const held = new Map<DocId, Held>();
  let layout: Layout;
  /** The challenges that the learner has opened from files, by their names, each with what is stored of it. */
  const files = new Map<string, { entry: ChallengeEntry; raw: string }>();
  /** Those that the browser has not taken, so that only this page knows of them. */
  const unsavedFiles = new Set<string>();
  /** A challenge by its name. One from a file was there before this site had another of that name. */
  const challengeHere = (name: string): ChallengeEntry | null => files.get(name)?.entry ?? challengeOf(name);
  const siteText = (program: Pick<Doc, 'isa' | 'origin'>) => textAsItCame(program, challengeHere);

  // ---- Reading and writing. A browser can refuse each of these.

  const read = (from: Storage | null, key: string): string | null => { try { return from?.getItem(key) ?? null; } catch { return null; } };
  const erase = (from: Storage | null, key: string) => { try { from?.removeItem(key); } catch { /* there is nothing then */ } };
  const put = (to: Storage | null, key: string, value: string): 'saved' | 'full' | 'refused' => {
    if (!to) return 'refused';
    try { to.setItem(key, value); return 'saved'; } catch (e) {
      const { name } = e as Error;
      return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' ? 'full' : 'refused';
    }
  };
  /** What follows `prefix` in the keys that begin with it. */
  const idsUnder = (prefix: string): string[] => {
    try {
      return Array.from({ length: local?.length ?? 0 }, (_, i) => local!.key(i)!).filter((k) => k?.startsWith(prefix)).map((k) => k.slice(prefix.length));
    } catch { return []; }
  };

  /** A stored document; `damaged` if there is something that this page cannot read, and null if there is nothing. */
  const stored = (id: DocId): Doc | 'damaged' | null => {
    const raw = read(local, DOC + id);
    if (raw === null) return null;
    const d = parsed(raw);
    if (!isFields(d) || typeof d.name !== 'string' || typeof d.source !== 'string') return 'damaged';
    // What this page does not know goes along, so that it is still there after the next change
    return {
      ...d, id, name: d.name, source: withLf(d.source), isa: text(d.isa, isaOf().id), breakpoints: linesIn(d.breakpoints),
      origin: originIn(d.origin), rev: text(d.rev, ''), changed: typeof d.changed === 'number' ? d.changed : 0,
    };
  };
  const readable = (id: DocId): Doc | null => { const d = stored(id); return d === 'damaged' ? null : d; };
  const allStored = () => idsUnder(DOC).flatMap((id) => readable(id) ?? []);

  const versions = (id: DocId): Version[] => {
    const list = parsed(read(local, VERSIONS + id));
    return Array.isArray(list) ? list.filter((v): v is Version => isFields(v) && typeof v.source === 'string' && typeof v.at === 'number') : [];
  };

  /**
   * Deletes one version after another: first of the document that was not changed for longest, and of each document the
   * text as it was opened last.
   */
  function* makeRoom(except?: DocId) {
    const ids = idsUnder(VERSIONS).filter((id) => id !== except).map((id) => ({ id, changed: readable(id)?.changed ?? -1 }));
    for (const { id } of ids.sort((a, b) => a.changed - b.changed)) {
      for (let left = versions(id); left.length;) {
        left = withoutOldest(left);
        if (!left.length || put(local, VERSIONS + id, JSON.stringify(left)) !== 'saved') { left = []; erase(local, VERSIONS + id); }
        yield;
      }
    }
  }

  /** Stores something that is worth more than earlier versions. If it does not fit without them either, they stay. */
  const store = (key: string, value: string) => {
    let result = put(local, key, value);
    if (result !== 'full') return result;
    const before = idsUnder(VERSIONS).map((id) => [VERSIONS + id, read(local, VERSIONS + id) ?? ''] as const), room = makeRoom();
    while (result === 'full' && !room.next().done) result = put(local, key, value);
    if (result !== 'saved') for (const [k, v] of before) put(local, k, v);
    return result;
  };

  const putVersions = (id: DocId, list: Version[]) => {
    let value = JSON.stringify(list);
    for (; list.length && value.length > ROOM / 2; value = JSON.stringify(list)) list = withoutOldest(list);
    if (!list.length) return;
    const room = makeRoom(id);
    const used = () => idsUnder(VERSIONS).filter((other) => other !== id).reduce((sum, other) => sum + (read(local, VERSIONS + other)?.length ?? 0), value.length);
    while (used() > ROOM && !room.next().done);
    while (put(local, VERSIONS + id, value) === 'full' && !room.next().done);
  };

  /** Keeps a text as an earlier version, unless it is the newest one already. Only a stored document has versions. */
  const addVersion = (id: DocId, why: Version['why'], source: string) => {
    if (!readable(id)) return;
    const list = versions(id), version: Version = { at: Date.now(), why, source: withLf(source) };
    if (list.at(-1)?.source !== version.source) putVersions(id, thinned([...list, version]));
  };

  // ---- What is open

  const openIds = () => [...layout.left.tabs, ...layout.right.tabs];
  const unchangedOf = (id: DocId) => layout.unchanged.find((u) => u.id === id);

  /**
   * `learner`: they opened or changed something, so the next browser tab starts with the same programs. Following a link is
   * nothing of that kind: it would take their programs away.
   */
  const setLayout = (next: Layout, learner = true) => {
    const ids = [...next.left.tabs, ...next.right.tabs];
    layout = { ...next, unchanged: next.unchanged.filter((u) => ids.includes(u.id)) };
    for (const [id, { unsaved }] of held) if (!unsaved && !ids.includes(id)) held.delete(id);
    const value = JSON.stringify(layout);
    put(session, LAYOUT, value);
    if (learner && read(local, LAYOUT) !== value) put(local, LAYOUT, value);
  };

  const unchangedProgram = (origin: Origin, isa: string, name: string, breakpoints: number[]): Unchanged => ({ id: random(), name, isa, breakpoints, origin });
  /** An empty program; in the usual instruction set if this page does not know `isa`. */
  const emptyProgram = (isa: string) => unchangedProgram({ kind: 'new' }, siteText({ isa, origin: { kind: 'new' } }) === null ? isaOf().id : isa, NEW_NAME, []);
  const alone = (u: Unchanged): Layout => ({ left: { tabs: [u.id], front: u.id }, right: { tabs: [], front: null }, active: 'left', unchanged: [u] });

  /** The layout with a document in front, on the side where it is already or else on the left. */
  const withFront = (l: Layout, id: DocId): Layout => {
    if (!l.left.tabs.includes(id) && l.right.tabs.includes(id)) return { ...l, right: { ...l.right, front: id }, active: 'right' };
    const tabs = l.left.tabs.includes(id) ? l.left.tabs : [...l.left.tabs, id];
    return { ...l, left: { ...l.left, tabs, front: id }, active: 'left' };
  };

  /** The layout without a document. Its neighbour comes to the front, and an empty program if nothing is left. */
  const without = (l: Layout, id: DocId): Layout => {
    const side = <T extends DocId | null>({ tabs, front, ...more }: { tabs: DocId[]; front: T }) => {
      const at = tabs.indexOf(id);
      return { ...more, tabs: tabs.filter((t) => t !== id), front: front === id ? tabs[at + 1] ?? tabs[at - 1] ?? null : front };
    };
    const left = side(l.left), right = side(l.right), active = right.front === null ? 'left' : l.active;
    if (left.front !== null) return { ...l, left: { ...left, front: left.front }, right, active };
    const empty = emptyProgram(get(id)?.isa ?? isaOf().id);
    return { ...l, left: { ...left, tabs: [empty.id], front: empty.id }, right, active, unchanged: [...l.unchanged, empty] };
  };

  /**
   * What the browser kept, without what is no longer there; null if nothing is left of it. Unchanged programs get new ids:
   * another browser tab can have started with the same ones, and the document that it makes of one is not ours. The draft
   * for a challenge is the same one in every tab.
   */
  const savedLayout = (raw: string | null): Layout | null => {
    const l = parsed(raw);
    if (!isFields(l)) return null;
    const unchanged = (Array.isArray(l.unchanged) ? l.unchanged : []).flatMap((u: unknown): Unchanged[] => {
      if (!isFields(u) || typeof u.id !== 'string' || typeof u.name !== 'string') return [];
      const program = { ...u, id: u.id, name: u.name, isa: text(u.isa, isaOf().id), breakpoints: linesIn(u.breakpoints), origin: originIn(u.origin) };
      // Another browser tab can have changed it and stored it since
      return readable(program.id) || siteText(program) === null ? [] : [program];
    });
    const ids = new Map(unchanged.map((u) => [u.id, u.origin.kind === 'challenge' && u.id === draftOf(u.origin.id) ? u.id : random()]));
    const sideOf = (v: unknown) => {
      const side = isFields(v) ? v : {}, tabs = idsIn(side.tabs).filter((id) => ids.has(id) || readable(id));
      const front = tabs.find((t) => t === side.front) ?? null;
      return { ...side, tabs: tabs.map((id) => ids.get(id) ?? id), front: front && (ids.get(front) ?? front) };
    };
    const left = sideOf(l.left), right = sideOf(l.right), front = left.front ?? left.tabs.at(0), other = right.front ?? right.tabs.at(0);
    const open = unchanged.map((u) => ({ ...u, id: ids.get(u.id)! }));
    if (front) return { ...l, left: { ...left, front }, right, active: l.active === 'right' && right.front ? 'right' : 'left', unchanged: open };
    // All programs of the left side were deleted in another browser tab
    return other ? { ...l, left: { ...left, tabs: right.tabs, front: other }, right: { ...right, tabs: [], front: null }, active: 'left', unchanged: open } : null;
  };

  // ---- Documents

  const look = (id: DocId): Held | null => {
    const here = held.get(id);
    if (here) return here;
    const unchanged = unchangedOf(id), source = unchanged && siteText(unchanged);
    if (source === null) return null; // the start of a challenge whose file was removed
    const doc = unchanged ? { ...unchanged, source: source!, rev: '', changed: 0 } : readable(id);
    return doc && { doc, base: unchanged ? null : doc.rev, unsaved: null };
  };
  const find = (id: DocId): Held | null => {
    const found = look(id);
    // From now on this is the text that the tab shows, whatever becomes of the stored one
    if (found && !unchangedOf(id) && openIds().includes(id)) held.set(id, found);
    return found;
  };

  /** A program by its id, as it is in this browser tab. */
  const get = (id: DocId): Doc | null => find(id)?.doc ?? null;

  const unsaved = () => [...held.values()].filter((h) => h.unsaved);

  const takenNames = (except: DocId) => new Set([...allStored(), ...unsaved().map((h) => h.doc)].filter((d) => d.id !== except).map((d) => d.name.toLowerCase()));

  /**
   * Stores a document, under another id if there is one that it does not go back to. That one then opens beside it, but
   * not if `inTab` is false: then the document only comes back to the list, and the tabs stay as they are.
   */
  const save = (h: Held, inTab = true): Kept => {
    const before = h.doc.id, there = stored(before), here = held.get(before);
    // One that is gone was deleted in another browser tab; what is changed here afterwards is there again
    const copy = (here && here !== h) || (there !== null && (there === 'damaged' || h.base === null || there.rev !== h.base));
    if (copy) {
      h.doc = { ...h.doc, id: random() };
      h.base = null;
      if (here === h) held.delete(before);
      for (const [hash, id] of imported) if (here === h && id === before) imported.set(hash, h.doc.id);
    }
    const { id } = h.doc;
    if (copy || !there || there.name !== h.doc.name) h.doc = { ...h.doc, name: freeName(h.doc.name, takenNames(id)) };
    h.doc = { ...h.doc, changed: Date.now(), rev: random() };

    const result = store(DOC + id, JSON.stringify(h.doc));
    if (result === 'saved') h.base = h.doc.rev;
    h.unsaved = result === 'saved' ? null : result;
    held.set(id, h);

    // The copy takes the place of the other document, which opens beside it
    const inPlace = (tabs: DocId[]) => tabs.flatMap((t) => (!copy || t !== before ? [t] : there === 'damaged' ? [id] : [id, before]));
    const front = <T extends DocId | null>(f: T) => (copy && f === before ? id : f);
    const { left, right } = layout;
    setLayout(copy && !inTab ? layout : {
      ...layout, unchanged: layout.unchanged.filter((u) => u.id !== before),
      left: { ...left, tabs: inPlace(left.tabs), front: front(left.front) }, right: { ...right, tabs: inPlace(right.tabs), front: front(right.front) },
    });
    recordImported();
    return { id, saved: result === 'saved' && copy ? 'changed-elsewhere' : result };
  };

  /** Tries again to store what the browser did not take, as after a deletion, which makes room. */
  const saveUnsaved = (): Stored[] => {
    for (const name of unsavedFiles) saveFile(name);
    for (const [challenge, work] of unsavedSolved) saveSolved(challenge, work);
    return unsaved().map((h) => ({ was: h.doc.id, ...save(h) }));
  };

  /** All documents, the last changed first, also those that could not be stored. */
  const list = (): Doc[] => {
    const here = unsaved().map((h) => h.doc);
    return [...here, ...allStored().filter((d) => !here.some((h) => h.id === d.id))].sort((a, b) => b.changed - a.changed);
  };

  const show = (id: DocId): boolean => {
    if (!get(id)) return false;
    setLayout(withFront(layout, id));
    return true;
  };

  const withBreakpoints = (l: Layout, id: DocId, breakpoints: number[]): Layout =>
    ({ ...l, unchanged: l.unchanged.map((u) => (u.id === id ? { ...u, breakpoints } : u)) });

  /** Opens an unchanged program, or brings it to the front if it is open and still unchanged, its name too. */
  const openUnchanged = (u: Unchanged): DocId => {
    const same = layout.unchanged.find((o) => o.isa === u.isa && o.name === u.name && JSON.stringify(o.origin) === JSON.stringify(u.origin));
    setLayout(withFront(same ? layout : { ...layout, unchanged: [...layout.unchanged, u] }, same?.id ?? u.id));
    return same?.id ?? u.id;
  };

  const exampleOf = (id: string, isa: string): Unchanged | null => {
    const e = isaOf(isa).examples.find((x) => x.id === id);
    return e ? unchangedProgram({ kind: 'example', id }, isa, e.file, [...e.breakpoints]) : null;
  };
  const openExample = (id: string, isa = isaOf().id): DocId | null => {
    const example = exampleOf(id, isa);
    return example && openUnchanged(example);
  };
  const openNew = (isa = isaOf().id): DocId => openUnchanged(emptyProgram(isa));

  /** Unchanged programs that another browser tab has made a document of, under the same id: from now on they are that document here too. */
  const adopt = (): DocId[] => {
    const ids = layout.unchanged.filter((u) => readable(u.id)).map((u) => u.id);
    if (ids.length) setLayout({ ...layout, unchanged: layout.unchanged.filter((u) => !ids.includes(u.id)) }, false);
    return ids;
  };

  /** Opens the learner's draft for a challenge, or else what it starts with. Null if this page does not have the challenge. */
  const openChallenge = (challenge: string): DocId | null => {
    const entry = challengeHere(challenge), usual = draftOf(challenge);
    if (!entry) return null;
    adopt();
    const id = held.has(usual) || readable(usual) ? usual : list().find((d) => isFor(d, challenge))?.id ?? usual;
    if (show(id)) return id;
    setLayout(withFront({ ...layout, unchanged: [...layout.unchanged, startOf(entry, challenge, id)] }, id));
    return id;
  };

  /** What a challenge begins with, under the id of its draft. */
  const startOf = ({ spec }: ChallengeEntry, challenge: string, id: DocId): Unchanged =>
    ({ id, name: `${spec.id}.s`, isa: spec.isa, breakpoints: [], origin: { kind: 'challenge', id: challenge } });

  /** Stores a program as a new document and opens it. */
  const add = (program: Pick<Doc, 'name' | 'source'> & Partial<Pick<Doc, 'isa' | 'breakpoints' | 'origin'>>, id: DocId = random()): Kept => {
    const { name, source, isa = isaOf().id, breakpoints = [], origin = { kind: 'new' } } = program;
    const kept = save({ doc: { id, name, isa, source: withLf(source), breakpoints: [...breakpoints], origin, rev: '', changed: 0 }, base: null, unsaved: null });
    show(kept.id);
    return kept;
  };

  /**
   * Opens a program from a file, or the document that has its text already: a saved result ends with a line end, which the
   * text in the editor need not have. One for a challenge is the draft for it; if there is another draft, both stay.
   * `challenge` is one that this page has.
   */
  const openFile = (name: string, source: string, challenge: string | null): DocId => {
    adopt();
    const bare = (text: string) => text.replace(/\n$/, '');
    const same = list().find((d) => bare(d.source) === bare(source) && (challenge === null ? d.name === name && d.origin.kind !== 'challenge' : isFor(d, challenge)));
    if (same && show(same.id)) return same.id;
    if (challenge === null) return add({ name, source, origin: { kind: 'file' } }).id;
    const taken = list().some((d) => isFor(d, challenge));
    return add({ name, source, isa: challengeHere(challenge)!.spec.isa, origin: { kind: 'challenge', id: challenge } }, taken ? random() : draftOf(challenge)).id;
  };

  // ---- Solved challenges

  /** Those that the browser has not taken, so that only this page knows of them. */
  const unsavedSolved = new Map<string, Solved>();
  /** What is stored of a challenge, with what this page does not know. One that cannot be read counts as nothing. */
  const entryOf = (challenge: string): Fields => { const e = parsed(read(local, CHALLENGE + challenge)); return isFields(e) ? e : {}; };
  const solvedOf = (challenge: string) => unsavedSolved.get(challenge) ?? solvedIn(entryOf(challenge));

  /** Notes that a challenge is solved. What a newer version of it was solved with stays. */
  const saveSolved = (challenge: string, work: Solved) => {
    const { source, ...before } = entryOf(challenge), newer = typeof before.version === 'number' && before.version > (work.version ?? 0);
    const result = store(CHALLENGE + challenge, JSON.stringify(newer ? { ...before, source, solved: true } : { ...before, ...work, solved: true }));
    if (result === 'saved') unsavedSolved.delete(challenge); else unsavedSolved.set(challenge, work);
    return result;
  };

  /**
   * Takes the program out of a solved challenge, which stays solved, when its draft is deleted. After a conflict there can
   * be another draft: then only if the program is the deleted one.
   */
  const takeSolution = (challenge: string, deleted: Doc): Removed['solution'] => {
    const { version, source } = solvedOf(challenge) ?? {};
    if (source !== deleted.source && list().some((d) => d.id !== deleted.id && isFor(d, challenge))) return undefined;
    const { source: there, ...entry } = entryOf(challenge), here = unsavedSolved.get(challenge);
    if (there !== undefined) put(local, CHALLENGE + challenge, JSON.stringify(entry));
    if (here) unsavedSolved.set(challenge, { version: here.version, costs: here.costs });
    return source === undefined ? undefined : { version, source };
  };

  /** Puts it back, unless the challenge was solved anew since. */
  const returnSolution = (challenge: string, { version, source }: NonNullable<Removed['solution']>) => {
    const now = solvedOf(challenge);
    if (now && now.source === undefined && now.version === version) saveSolved(challenge, { ...now, source });
  };

  // ---- Challenges from files

  const saveFile = (name: string) => {
    const { spec, timing, starter } = files.get(name)!.entry;
    const result = store(CHALLENGE + name, JSON.stringify({ ...entryOf(name), file: { spec, timing, starter } }));
    if (result === 'saved') unsavedFiles.delete(name); else unsavedFiles.add(name);
    return result;
  };

  /** Keeps a challenge from a file, in the place of an earlier one with its name. What the learner has done for that one stays. */
  const keepChallenge = ({ spec, timing, starter }: Pick<ChallengeEntry, 'spec' | 'timing' | 'starter'>) => {
    const name = nameOf(spec), before = files.get(name), raw = JSON.stringify({ spec, timing, starter });
    if (before?.raw !== raw) files.set(name, { entry: { spec, timing, starter, costs: [], solutions: [] }, raw });
    return { before: before?.entry ?? null, changed: before !== undefined && before.raw !== raw, saved: saveFile(name) };
  };

  /** Reads them again, and says which ones are others now or are gone. */
  const readFiles = (): string[] => {
    const there = new Map(idsUnder(CHALLENGE).flatMap((name) => {
      const { file } = entryOf(name), entry = fromFile(name, file);
      return entry ? [[name, { entry, raw: JSON.stringify(file) }] as const] : [];
    }));
    const changed = [...new Set([...files.keys(), ...there.keys()])].filter((name) => !unsavedFiles.has(name) && files.get(name)?.raw !== there.get(name)?.raw);
    for (const name of changed) {
      const now = there.get(name);
      if (now) files.set(name, now); else files.delete(name);
    }
    return changed;
  };

  /** Closes what a challenge started with that is no longer here. A draft for it stays, as a program like any other. */
  const closeStarts = () => { for (const u of layout.unchanged) if (siteText(u) === null) setLayout(without(layout, u.id), false); };

  // ---- What earlier releases kept

  /** Old entries, by their hash, whose document could not be stored yet or that could not be noted down. */
  const imported = new Map<string, DocId>();

  const importedIds = (): Record<string, DocId> => {
    const map = parsed(read(local, IMPORTED));
    return isFields(map) ? map as Record<string, DocId> : {};
  };

  /** Notes which entries have been taken over. Not before the document is stored: until then only the old entry has the text. */
  const recordImported = () => {
    const done = [...imported].filter(([, id]) => !held.get(id)?.unsaved);
    if (done.length && store(IMPORTED, JSON.stringify({ ...importedIds(), ...Object.fromEntries(done) })) === 'saved') for (const [hash] of done) imported.delete(hash);
  };

  /** Takes over the two programs of earlier releases. Their entries stay, for a site that has to go back. */
  const takeOver = () => {
    const isa = isaOf();
    for (const key of BEFORE) {
      const raw = read(local, key), old = parsed(raw);
      if (!raw || !isFields(old) || typeof old.source !== 'string' || importedIds()[hashOf(raw)] !== undefined) continue;
      const source = withLf(old.source), breakpoints = linesIn(old.breakpoints), example = text(old.exampleId, '');
      const unchanged = !source.trim() || source === isa.newFile || isa.examples.some((e) => e.source === source);
      const same = allStored().find((d) => d.source === source); // the last time was interrupted
      let id: DocId = '';
      if (unchanged) {
        const opened = source === isa.newFile ? openNew() : example ? openExample(example) : null;
        if (opened) setLayout(withBreakpoints(layout, opened, breakpoints));
      } else if (same) {
        show(id = same.id);
      } else {
        ({ id } = add({ name: text(old.fileName, NEW_NAME), source, breakpoints, origin: example ? { kind: 'example', id: example } : { kind: 'new' } }));
      }
      imported.set(hashOf(raw), id);
      recordImported(); // last, so that nothing is left out if this is interrupted
    }
  };

  const start = () => {
    readFiles();
    const before = savedLayout(read(session, LAYOUT)) ?? savedLayout(read(local, LAYOUT));
    const first = exampleOf(isaOf().examples[0].id, isaOf().id)!;
    layout = before ?? alone(first);
    takeOver();
    // The example of a first visit is not what somebody comes back for
    if (!before && openIds().length > 1 && unchangedOf(first.id) && layout.left.front !== first.id) layout = without(layout, first.id);
    setLayout(layout, false);
  };
  start();

  let cleared = read(local, CLEARED), clearings = 0;
  /** Nothing is open but an empty program. */
  const startAfresh = () => {
    clearings++;
    held.clear();
    unsavedSolved.clear();
    files.clear();
    unsavedFiles.clear();
    imported.clear();
    setLayout(alone(emptyProgram(isaOf().id)), false);
  };

  /** Changes when all programs are deleted, here or in another browser tab. */
  const era = () => `${clearings} ${read(local, CLEARED)}`;

  /**
   * Deletes a document with its versions, and what an earlier release kept of it. A solved challenge stays solved without
   * its draft. Null if it is only closed: an unchanged program, or a document that another browser tab has changed since
   * this one read it. saveUnsaved() can use the room.
   */
  const remove = (id: DocId): Removed | null => {
    const h = held.get(id), there = stored(id);
    const another = !!h && there !== null && (there === 'damaged' || there.rev !== h.base); // nobody has seen that text here
    const doc = unchangedOf(id) ? null : h?.unsaved ? h.doc : another || there === 'damaged' ? null : there ?? h?.doc ?? null;
    const solution = doc && !another && doc.origin.kind === 'challenge' ? takeSolution(doc.origin.id, doc) : undefined;
    const removed = doc && { doc, versions: another ? [] : versions(id), ...(solution && { solution }) };
    if (removed) {
      if (!another) for (const key of [DOC, VERSIONS]) erase(local, key + id);
      for (const key of BEFORE) {
        const raw = read(local, key), old = parsed(raw);
        if (raw && (importedIds()[hashOf(raw)] === id || imported.get(hashOf(raw)) === id || (isFields(old) && withLf(text(old.source, '')) === removed.doc.source))) erase(local, key);
      }
    }
    setLayout(without(layout, id));
    held.delete(id);
    for (const [hash, of] of imported) if (of === id) imported.delete(hash);
    return removed;
  };

  return {
    get layout() { return layout; },
    get,
    /** Whether a program is an example, an empty one or the start of a challenge as it came. */
    isUnchanged: (id: DocId) => !!unchangedOf(id),
    /** The programs that are open, in their order. One that is not shown yet can still change in another browser tab. */
    open: (): Doc[] => [...new Set(openIds())].flatMap((id) => look(id)?.doc ?? []),
    list,
    /** The documents whose last change is only in memory: the page must not close without a question. */
    unsaved: () => unsaved().map(({ doc, unsaved: why }) => ({ id: doc.id, name: doc.name, why: why! })),
    saveUnsaved,

    /**
     * Takes over what other browser tabs have made of the programs that were shown here, and says of which. Nothing is
     * stored: the other tab would take that for a change of its own text. A text that waits for room is not given up, and
     * one that was deleted stays until its tab is closed.
     */
    catchUp: (): DocId[] => [...adopt(), ...[...held.values()].flatMap((h) => {
      const there = h.unsaved ? null : readable(h.doc.id);
      if (!there || there.rev === h.base) return [];
      h.doc = there;
      h.base = there.rev;
      return [there.id];
    })],

    /** Brings a program to the front, in a new tab if it has none. False if there is no such program. */
    show,
    openExample,
    openNew,
    openChallenge,
    /** Shows an example that a link names, and nothing else. The next browser tab still starts with the learner's programs. */
    openAlone: (id: string, isa = isaOf().id): DocId | null => {
      const original = exampleOf(id, isa);
      const example = layout.unchanged.find((u) => u.isa === isa && u.name === original?.name && u.origin.kind === 'example' && u.origin.id === id) ?? original;
      if (example) setLayout(alone(example), false);
      return example?.id ?? null;
    },
    add,
    openFile,
    /** Closes its tabs. The document stays. */
    close: (id: DocId) => setLayout(without(layout, id)),

    /** A new text, new breakpoints or both. The first new text makes a document of an unchanged program. */
    edit: (id: DocId, source: string, breakpoints?: number[]): Kept | null => {
      const h = find(id), unchanged = unchangedOf(id);
      if (!h) return null;
      const before = h.doc, next = { ...before, source: withLf(source), breakpoints: [...breakpoints ?? before.breakpoints] };
      if (next.source === before.source) {
        if (sameLines(next.breakpoints, before.breakpoints)) return { id, saved: h.unsaved ?? 'saved' };
        if (unchanged) {
          setLayout(withBreakpoints(layout, id, next.breakpoints));
          return { id, saved: 'saved' };
        }
      }
      h.doc = next;
      const kept = save(h);
      if (unchanged) addVersion(kept.id, 'opened', before.source);
      return kept;
    },

    /** Gives a program another name, unless it is empty or that of another document. */
    rename: (id: DocId, to: string): Kept | 'empty' | 'taken' | null => {
      const h = find(id), name = to.trim(), unchanged = unchangedOf(id);
      if (!h) return null;
      if (!name) return 'empty';
      if (takenNames(id).has(name.toLowerCase())) return 'taken';
      if (unchanged) {
        setLayout({ ...layout, unchanged: layout.unchanged.map((u) => (u === unchanged ? { ...u, name } : u)) });
        return { id, saved: 'saved' };
      }
      h.doc = { ...h.doc, name };
      return save(h);
    },

    remove,
    /**
     * Puts the draft for a challenge back to what it began with, in its tab. The draft is deleted as by remove(), and
     * restore() brings it back. Null, and nothing is changed, if another browser tab has changed it since this one read it.
     */
    startAgain: (id: DocId): Removed | null => {
      const before = layout, { origin } = get(id) ?? {}, entry = origin?.kind === 'challenge' ? challengeHere(origin.id) : null;
      if (!entry || unchangedOf(id)) return null;
      const h = held.get(id), there = h?.unsaved ? stored(id) : null; // the start cannot lie over an entry of another tab's
      if (there && (there === 'damaged' || there.rev !== h!.base)) return null;
      const removed = remove(id);
      setLayout(removed ? { ...before, unchanged: [...before.unchanged, startOf(entry, (origin as { id: string }).id, id)] } : before);
      return removed;
    },

    /** Brings a deleted document back, without opening it. */
    restore: ({ doc, versions: earlier, solution }: Removed): Kept => {
      const kept = save({ doc, base: null, unsaved: null }, false);
      if (earlier.length && readable(kept.id)) putVersions(kept.id, earlier);
      if (solution && doc.origin.kind === 'challenge') returnSolution(doc.origin.id, solution);
      return kept;
    },

    /** Deletes all programs from this browser, those of earlier releases and challenges from files too, and no challenge is solved any more. Settings stay. */
    removeAll: () => {
      for (const prefix of [DOC, VERSIONS, CHALLENGE]) for (const id of idsUnder(prefix)) erase(local, prefix + id);
      for (const key of [...BEFORE, IMPORTED, LAYOUT]) erase(local, key);
      put(local, CLEARED, cleared = random());
      startAfresh();
    },

    /**
     * Whether another browser tab has deleted all programs since the last look. Then they are gone here too: this tab would
     * store them again, on a computer that somebody else uses next.
     */
    clearedElsewhere: (): boolean => {
      const now = read(local, CLEARED);
      if (now === null || now === cleared) return false;
      cleared = now;
      startAfresh();
      return true;
    },

    versions,
    addVersion,

    /** The challenges that the learner has opened from files. */
    fromFiles: (): ChallengeEntry[] => [...files.values()].map(({ entry }) => entry),
    keepChallenge,
    /** Takes over what other browser tabs have made of them, and says which ones are others now or are gone. */
    refreshChallenges: (): string[] => {
      const changed = readFiles();
      if (changed.length) closeStarts();
      return changed;
    },
    /** Forgets what the file of a challenge said. That it is solved stays, for when the learner opens the file again. */
    removeChallenge: (name: string) => {
      const { file: _, ...rest } = entryOf(name);
      if (!Object.keys(rest).length || put(local, CHALLENGE + name, JSON.stringify(rest)) !== 'saved') erase(local, CHALLENGE + name);
      files.delete(name);
      unsavedFiles.delete(name);
      closeStarts();
    },

    /** The solved challenges, each under the name that `nameOf` gives. */
    solved: (): Record<string, Solved> =>
      Object.fromEntries([...new Set([...idsUnder(CHALLENGE), ...unsavedSolved.keys()])].flatMap((id) => { const s = solvedOf(id); return s ? [[id, s]] : []; })),
    era,
    /**
     * Notes that a program solves a challenge, and whether the browser took that. `since` is what era() said when the check
     * began: null, and nothing is stored, if all work was deleted meanwhile. Without a draft only its text is left out.
     */
    solve: (challenge: string, { source, ...work }: Required<Solved>, since: string): 'saved' | 'full' | 'refused' | null => {
      if (era() !== since) return null;
      return saveSolved(challenge, list().some((d) => isFor(d, challenge)) ? { ...work, source } : work);
    },
  };
}
