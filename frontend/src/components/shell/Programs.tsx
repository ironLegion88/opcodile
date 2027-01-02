'use client';

import { useEffect, useRef, useState } from 'react';
import { Ellipsis, FilePlus, X } from 'lucide-react';
import { downloadProgram } from '@/lib/download';
import { deletedText, useIsa, useStudio } from '@/lib/store';
import { DIALOG, DIALOG_BUTTON, MyPrograms, RenameDialog, type ListHandle, type RenameHandle } from './MyPrograms';
import { focusContent, Notice, NOTICE_BUTTON } from './Notice';

const ICON_BUTTON = 'h-9 w-9 shrink-0 grid place-items-center rounded-lg text-ink-2 hover:bg-figure hover:text-ink';

/**
 * A closed list changes at every arrow key in some browsers, which would bring one program after another to the front and
 * end a run. So a key that chooses opens the list instead, where Enter decides.
 */
function openList(e: React.KeyboardEvent<HTMLSelectElement>) {
  const list = e.currentTarget, chooses = e.key.length === 1 ? e.key !== ' ' : /^(Arrow|Page|Home$|End$)/.test(e.key);
  if (!chooses || e.ctrlKey || e.altKey || e.metaKey || !('showPicker' in list)) return;
  try { if (list.matches(':open')) return; } catch { /* a browser that does not know it */ }
  e.preventDefault();
  try { list.showPicker(); } catch { /* only right after a key or a click */ }
}

const saveHere = () => { const { fileName, source } = useStudio.getState(); downloadProgram(fileName, source); };

/** The program in the editor: which one it is, a new one, and what can be done with it. */
export default function Programs() {
  const { examples } = useIsa();
  const doc = useStudio((s) => s.doc), fileName = useStudio((s) => s.fileName);
  const open = useStudio((s) => s.open), others = useStudio((s) => s.others), unsaved = useStudio((s) => s.unsaved);
  const { show, openExample, newFile, refresh } = useStudio.getState();
  const front = open.find((o) => o.id === doc)?.label ?? fileName;
  const option = ({ id, label, unsaved: lost }: (typeof open)[number]) => <option key={id} value={id}>{label}{lost && ' · not saved'}</option>;

  // Only then: a page that always asks teaches people to press Leave
  const ask = unsaved.length > 0;
  useEffect(() => {
    if (!ask) return;
    const onLeave = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [ask]);

  return (
    <>
      <label className="relative flex items-center min-w-0">
        <span className="sr-only">Program</span>
        <select value={doc} onFocus={refresh} onKeyDown={openList}
          onChange={({ target: { value } }) => (examples.some((x) => x.id === value) ? openExample(value) : show(value))}
          className="appearance-none min-w-0 h-9 pl-3 pr-8 rounded-lg border border-transparent hover:border-edge bg-transparent mono text-[13px] text-ink cursor-pointer max-w-[min(46vw,300px)]">
          <optgroup label="Open programs">{open.map(option)}</optgroup>
          {others.length > 0 && <optgroup label="My programs">{others.map(option)}</optgroup>}
          <optgroup label="Examples">{examples.map((x) => <option key={x.id} value={x.id}>{x.file}  ·  {x.title}</option>)}</optgroup>
        </select>
        <span aria-hidden="true" className="sm:hidden pointer-events-none absolute inset-y-0 left-0 right-7 flex items-center pl-3 mono text-[13px] text-ink bg-paper rounded-lg truncate">{front}</span>
        <svg className="pointer-events-none absolute right-2.5 text-ink-3" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      </label>
      {/* Two programs can have the same status line, so a screen reader hears which one is there now */}
      <span aria-live="polite" className="sr-only">{front}</span>
      <div className="flex items-center">
        <button onClick={newFile} className={ICON_BUTTON} title="New empty program" aria-label="New empty program"><FilePlus size={17} strokeWidth={1.8} /></button>
        <ProgramMenu />
      </div>
    </>
  );
}

/** A line of the program menu. `leave` closes the menu, before anything that `act` opens takes the focus. */
function Item({ text, act, leave, off = false }: { text: string; act: () => void; leave: () => void; off?: boolean }) {
  return (
    <button role="menuitem" tabIndex={-1} aria-disabled={off || undefined} onClick={off ? undefined : () => { leave(); act(); }}
      className="block w-full h-9 px-3 text-left text-[13px] text-ink rounded-md truncate hover:bg-figure focus:bg-figure aria-disabled:text-ink-3 aria-disabled:hover:bg-transparent">{text}</button>
  );
}

function ProgramMenu() {
  const fileName = useStudio((s) => s.fileName), own = useStudio((s) => s.own);
  const { close, duplicate, remove } = useStudio.getState();
  const [shown, setShown] = useState(false);
  const area = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null), rename = useRef<RenameHandle>(null), list = useRef<ListHandle>(null);
  const items = () => [...area.current!.querySelectorAll<HTMLElement>('[role=menuitem]')];
  const leave = () => { setShown(false); button.current?.focus(); };

  /** A press leaves the focus where it is. Safari would take it from the menu, which then closes before the click. */
  const stay = (e: React.MouseEvent) => e.preventDefault();

  useEffect(() => { if (shown) items()[0].focus(); }, [shown]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const all = items(), at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
    if (to !== undefined) { e.preventDefault(); all.at(to % all.length)?.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); leave(); }
    else if (e.key === 'Tab') setShown(false);
  };

  return (
    <div ref={area} className="relative" onBlur={(e) => { if (!area.current?.contains(e.relatedTarget)) setShown(false); }}>
      <button ref={button} onMouseDown={stay} onClick={() => setShown(!shown)} onKeyDown={(e) => { if (e.key === 'ArrowDown' && !shown) { e.preventDefault(); setShown(true); } }}
        aria-haspopup="menu" aria-expanded={shown} title="What to do with this program" aria-label="Program menu" className={ICON_BUTTON}>
        <Ellipsis size={17} strokeWidth={1.8} />
      </button>
      {shown && (
        <div role="menu" aria-label="Program menu" onKeyDown={onKeyDown} onMouseDown={stay} className="absolute z-40 top-full right-0 mt-1 p-1 max-w-[min(280px,calc(100vw-48px))] sm:max-w-[360px] rounded-lg border border-edge bg-sheet">
          <Item leave={leave} text={`Rename ${fileName}…`} act={() => rename.current!.ask({ id: useStudio.getState().doc, name: fileName })} />
          <Item leave={leave} text={`Duplicate ${fileName}`} act={duplicate} />
          <Item leave={leave} text={`Download ${fileName}`} act={saveHere} />
          <Item leave={leave} text={`Close ${fileName}`} act={() => close()} />
          <Item leave={leave} text={`Delete ${fileName}`} act={() => remove()} off={!own} />
          <div role="separator" className="my-1 border-t border-rule" />
          <Item leave={leave} text="Open a file…" act={() => file.current!.click()} />
          <Item leave={leave} text="My programs…" act={() => list.current!.open()} />
          <Item leave={leave} text="Delete programs and reset challenges…" act={() => dialog.current?.showModal()} />
        </div>
      )}
      {/* Every kind of file: some systems would not let anybody choose a .s file. The same one can be chosen again */}
      <input ref={file} type="file" hidden onChange={({ target }) => { const chosen = target.files?.[0]; target.value = ''; if (chosen) void useStudio.getState().openFile(chosen); }} />
      <dialog ref={dialog} aria-labelledby="delete-all-h" className={`${DIALOG} max-w-[440px]`}>
        <h2 id="delete-all-h" className="m-0 text-[17px] font-bold">Delete all programs and reset all challenges?</h2>
        <p className="mt-2 mb-4 text-[14px] text-ink-2">All programs that you have written or changed here are deleted, with their earlier versions. Every challenge counts as not solved again, and those that you opened from files are removed. This holds for the whole browser, also for its other tabs, and nobody can bring it back. The examples and your settings stay.</p>
        <form method="dialog" className="flex flex-wrap justify-end gap-2">
          <button autoFocus className={DIALOG_BUTTON}>Keep everything</button>
          <button onClick={() => void useStudio.getState().removeAll()} className="h-9 px-3 rounded-lg border border-correction bg-sheet text-[13px] font-semibold text-correction hover:bg-correction-tint">Delete and reset</button>
        </form>
      </dialog>
      <MyPrograms ref={list} onRename={(program) => rename.current!.ask(program)} />
      <RenameDialog ref={rename} />
    </div>
  );
}

/** What the learner must know about their programs: one that is not saved, and one that was deleted. */
export function ProgramNotices() {
  const lost = useStudio((s) => s.unsaved.find((u) => u.id === s.doc));
  const deleted = useStudio((s) => s.deleted);
  return (
    <>
      {lost && (
        <Notice kind="error" text={lost.why === 'full'
          ? `This browser has no room left, so ${lost.name} is not saved. Download it, or delete programs that you no longer need.`
          : `This browser does not let the page keep anything, so ${lost.name} is gone when you leave. Download it to keep it.`}>
          <button onClick={saveHere} className={NOTICE_BUTTON}>Download</button>
        </Notice>
      )}
      {deleted && (
        <Notice kind="info" text={deletedText(deleted)}>
          <button onClick={() => { focusContent(); useStudio.getState().undoDelete(); }} className={NOTICE_BUTTON}>Undo</button>
          <button onClick={() => { focusContent(); useStudio.getState().forgetDeleted(); }} aria-label="Dismiss" className="mt-0.5 text-ink-3 hover:text-ink"><X size={16} /></button>
        </Notice>
      )}
    </>
  );
}
