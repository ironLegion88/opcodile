'use client';

import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { X } from 'lucide-react';
import { runOf, useStudio, type Listed } from '@/lib/store';
import { useMedia } from '@/lib/useMedia';

const PANEL = 'program-panel', tabId = (id: string) => `program-tab-${id}`;

/** A press on a tab leaves the focus where it is, so that whoever was typing goes on typing. */
const stay = (e: React.MouseEvent) => e.preventDefault();

/** Closes a program. If its tab had the focus, the neighbour that takes its place gets it. */
function close(id: string) {
  const { open } = useStudio.getState(), at = open.findIndex((o) => o.id === id), next = open[at + 1] ?? open[at - 1];
  const focused = document.activeElement?.id === tabId(id);
  flushSync(() => useStudio.getState().close(id));
  if (focused) document.getElementById(tabId(next?.id ?? useStudio.getState().doc))?.focus();
}

/** The arrow keys, Home and End only move the focus: Enter brings a program to the front, because that can end a run. */
function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return; // Alt+Left is the browser's Back
  const { open } = useStudio.getState(), at = open.findIndex((o) => tabId(o.id) === document.activeElement?.id);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: open.length - 1 }[e.key];
  if (at < 0 || (to === undefined && e.key !== 'Delete')) return;
  e.preventDefault();
  if (to === undefined) { if (!e.repeat) close(open[at].id); } // a held key would close one after another
  else document.getElementById(tabId(open[(to + open.length) % open.length].id))?.focus();
}

function Tab({ program: { id, name, label, unsaved } }: { program: Listed }) {
  const on = useStudio((s) => s.doc === id), run = useStudio((s) => runOf(s, id)), paused = useStudio((s) => s.sim?.state === 'paused' && !s.stepping);
  return (
    <button role="tab" id={tabId(id)} aria-selected={on} aria-controls={on ? PANEL : undefined} tabIndex={on ? 0 : -1}
      onMouseDown={stay} onClick={() => { if (!on) useStudio.getState().show(id); }} onAuxClick={(e) => { if (e.button === 1) close(id); }}
      className={`relative shrink-0 h-10 pl-3 pr-1 flex items-center gap-1 mono text-[13px] whitespace-nowrap border-b-2 ${on ? 'border-control text-ink font-semibold' : 'border-transparent text-ink-2 hover:text-ink'}`}>
      <span className="max-w-[260px] truncate">{label}</span>
      {run && (
        <>
          <span className="sr-only">({run})</span>
          <span aria-hidden="true" title={run} className={`ml-1 w-2 h-2 rounded-full ${paused ? 'bg-ink' : 'bg-control motion-safe:animate-pulse'}`} />
        </>
      )}
      {unsaved && <span className="font-normal text-correction"> · not saved</span>}
      {/* For the pointer only: a button inside a tab is not announced. The keyboard has Delete, and the menu has Close */}
      <span aria-hidden="true" title={`Close ${name}`} onClick={(e) => { e.stopPropagation(); close(id); }}
        className="w-6 h-6 grid place-items-center rounded-md text-ink-3 hover:bg-figure hover:text-ink"><X size={14} strokeWidth={1.8} /></span>
    </button>
  );
}

/** The open programs as tabs over the editor. Where there is no room for them, the header's list has to do. */
export default function ProgramTabs({ className, children }: { className: string; children: React.ReactNode }) {
  const open = useStudio((s) => s.open), doc = useStudio((s) => s.doc);
  const strip = useRef<HTMLDivElement>(null), room = useMedia('(min-width: 768px) and (min-height: 400px)');

  // Not scrollIntoView(), which would move the page too. And not when others are closed: the strip stays where the pointer is
  useEffect(() => {
    const el = strip.current, tab = document.getElementById(tabId(doc));
    if (!el || !tab) return;
    const left = tab.offsetLeft, right = left + tab.offsetWidth;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
  }, [doc, room]);

  return (
    <>
      <div className="relative shrink-0 bg-paper hidden md:not-short:block">
        {/* Not the tab list's own border: outside it, half of the front tab's line would be cut off */}
        <div className="absolute inset-x-0 bottom-0 border-b border-rule" />
        <div ref={strip} role="tablist" aria-label="Programs" onKeyDown={onKeyDown} className="relative flex items-end gap-1 px-2 overflow-x-auto">
          {open.map((p) => <Tab key={p.id} program={p} />)}
        </div>
      </div>
      <div className={className} {...(room && { role: 'tabpanel', id: PANEL, 'aria-labelledby': tabId(doc) })}>{children}</div>
    </>
  );
}
