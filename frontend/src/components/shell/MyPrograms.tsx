'use client';

import { useImperativeHandle, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Download, Pencil, Trash2 } from 'lucide-react';
import { downloadProgram } from '@/lib/download';
import { when } from '@/lib/format';
import { deletedText, sourceOf, useStudio, type Listed } from '@/lib/store';

export const DIALOG = 'm-auto w-[calc(100vw-32px)] p-5 rounded-lg border border-edge bg-paper text-ink backdrop:bg-ink/40';
export const DIALOG_BUTTON = 'h-9 px-3 rounded-lg border border-edge bg-sheet text-[13px] hover:border-ink-3';
const ICON = 'h-9 w-9 shrink-0 grid place-items-center rounded-lg text-ink-2 hover:bg-figure hover:text-ink';

export interface RenameHandle { ask: (program: { id: string; name: string }) => void }

/** Asks for another name of a program. It can stand on top of the list of all programs. */
export function RenameDialog({ ref }: { ref: React.Ref<RenameHandle> }) {
  const dialog = useRef<HTMLDialogElement>(null), field = useRef<HTMLInputElement>(null);
  const [program, setProgram] = useState<{ id: string; name: string } | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);

  useImperativeHandle(ref, () => ({
    ask: (asked) => {
      flushSync(() => { setProgram(asked); setWrong(null); });
      dialog.current!.showModal();
      const dot = asked.name.lastIndexOf('.');
      field.current!.focus();
      field.current!.setSelectionRange(0, dot > 0 ? dot : asked.name.length);
    },
  }));

  const take = (e: React.FormEvent) => {
    e.preventDefault();
    const name = field.current!.value.trim(), why = useStudio.getState().rename(program!.id, name);
    if (!why) { dialog.current!.close(); return; }
    setWrong(why === 'empty' ? 'A program needs a name.' : `Another program is called ${name} already.`);
    field.current!.focus();
  };

  return (
    <dialog ref={dialog} aria-labelledby="rename-h" onClose={() => setProgram(null)} className={`${DIALOG} max-w-[400px]`}>
      {program && (
        <form onSubmit={take} noValidate>
          <h2 id="rename-h" className="m-0 text-[17px] font-bold [overflow-wrap:anywhere]">Rename {program.name}</h2>
          <label className="block mt-3 text-[13px] text-ink-2">
            Name
            <input ref={field} defaultValue={program.name} onChange={() => setWrong(null)} spellCheck={false} autoComplete="off" maxLength={80}
              aria-invalid={!!wrong || undefined} aria-describedby="rename-wrong"
              className="block mt-1 w-full h-9 px-2.5 rounded-lg border border-edge bg-sheet mono text-[13px] text-ink aria-invalid:border-correction" />
          </label>
          <p id="rename-wrong" role="alert" className="min-h-5 mt-1 mb-3 text-[13px] text-correction">{wrong}</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => dialog.current!.close()} className={DIALOG_BUTTON}>Cancel</button>
            <button className={`${DIALOG_BUTTON} font-semibold`}>Rename</button>
          </div>
        </form>
      )}
    </dialog>
  );
}

export interface ListHandle { open: () => void }

/** All programs that this browser keeps, and what can be done with each. */
export function MyPrograms({ ref, onRename }: { ref: React.Ref<ListHandle>; onRename: RenameHandle['ask'] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** The programs in the order that they had when the list was opened: a row must not jump away from a name that was just changed. */
  const [order, setOrder] = useState<string[] | null>(null);
  useImperativeHandle(ref, () => ({
    open: () => {
      useStudio.getState().refresh();
      flushSync(() => setOrder(mine(useStudio.getState()).map((p) => p.id)));
      dialog.current!.showModal();
    },
  }));
  return (
    <dialog ref={dialog} aria-labelledby="my-programs-h" onClose={() => setOrder(null)} className={`${DIALOG} max-w-[620px]`}>
      <h2 id="my-programs-h" className="m-0 text-[17px] font-bold">My programs</h2>
      {order && <Rows order={order} onRename={onRename} close={() => dialog.current!.close()} />}
    </dialog>
  );
}

/** The learner's programs, the last changed first. */
const mine = ({ open, others }: { open: Listed[]; others: Listed[] }) => [...open, ...others].filter((p) => p.changed).sort((a, b) => b.changed - a.changed);

function Rows({ order, onRename, close }: { order: string[]; onRename: RenameHandle['ask']; close: () => void }) {
  const open = useStudio((s) => s.open), others = useStudio((s) => s.others), doc = useStudio((s) => s.doc), deleted = useStudio((s) => s.deleted);
  // What the page has to say since the list was opened stands behind it
  const notice = useStudio((s) => s.notice), [before] = useState(notice), news = notice === before ? null : notice?.text;
  const list = useRef<HTMLUListElement>(null), end = useRef<HTMLButtonElement>(null);
  const programs = mine({ open, others }).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const focus = (at: number) => (list.current?.querySelectorAll<HTMLElement>('[data-delete]')[at] ?? end.current)?.focus();

  const remove = (id: string, at: number) => {
    flushSync(() => useStudio.getState().remove(id));
    focus(Math.min(at, programs.length - 2)); // the next row, or the last one
  };
  const undo = () => {
    const { id } = deleted!.doc;
    flushSync(() => useStudio.getState().undoDelete());
    (list.current?.querySelector<HTMLElement>(`[data-delete="${id}"]`) ?? end.current)?.focus();
  };

  return (
    <>
      <p className="mt-1 mb-3 text-[13.5px] text-ink-2">They are only in this browser. Download what you want to keep.</p>
      {programs.length ? (
        <ul ref={list} className="relative m-0 p-0 list-none max-h-[50vh] overflow-y-auto border-y border-rule">
          {programs.map(({ id, name, changed, unsaved }, at) => (
            <li key={id} className="py-1.5 flex flex-wrap items-center gap-x-3 border-t border-rule first:border-t-0">
              <p className="m-0 flex-1 basis-[200px] min-w-0">
                <span className="block mono text-[13px] text-ink [overflow-wrap:anywhere]">{name}</span>
                <span className="block text-[12.5px] text-ink-3">
                  Changed {when(changed)}{id === doc ? ' · in the editor' : open.some((o) => o.id === id) && ' · open'}{unsaved && <span className="text-correction"> · not saved</span>}
                </span>
              </p>
              <span className="flex items-center gap-1">
                <button onClick={() => { close(); useStudio.getState().show(id); }} aria-label={`Open ${name}`} className={DIALOG_BUTTON}>Open</button>
                <button onClick={() => onRename({ id, name })} title="Rename" aria-label={`Rename ${name}`} className={ICON}><Pencil size={16} strokeWidth={1.8} /></button>
                <button onClick={() => downloadProgram(name, sourceOf(id))} title="Download" aria-label={`Download ${name}`} className={ICON}><Download size={16} strokeWidth={1.8} /></button>
                <button data-delete={id} onClick={() => remove(id, at)} onKeyDown={(e) => { if (e.repeat) e.preventDefault(); /* a held key would delete row after row */ }} title="Delete" aria-label={`Delete ${name}`} className={ICON}><Trash2 size={16} strokeWidth={1.8} /></button>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="caption py-4 border-y border-rule">There are none yet. A program is kept here as soon as you write one or change an example.</p>}
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="status" className="flex-1 min-w-0 text-[13.5px] [overflow-wrap:anywhere]">
          {news && <p className="m-0">{news}</p>}
          {deleted && <p className="m-0">{deletedText(deleted)}</p>}
        </div>
        {deleted && <button onClick={undo} className={DIALOG_BUTTON}>Undo</button>}
        <button ref={end} onClick={close} className={DIALOG_BUTTON}>Close</button>
      </div>
    </>
  );
}
