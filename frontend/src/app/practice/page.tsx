'use client';

import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import ChallengeLink from '@/components/code/ChallengeLink';
import { focusContent } from '@/components/shell/Notice';
import Page from '@/components/shell/Page';
import { nameOf, type ChallengeEntry } from '@/isa/challenge';
import { progressText } from '@/lib/challenge';
import { useIsa, useStudio } from '@/lib/store';

/** The set that this page lists. Others have pages of their own. */
const SET = 'practice';

/** A challenge in a list. `n` is its number there, if it has one, and `remove` forgets it, if it came from a file. */
function Row({ entry, n, remove }: { entry: ChallengeEntry; n?: number; remove?: () => void }) {
  const { spec } = entry, name = nameOf(spec);
  const solved = useStudio((s) => s.solved[name]), started = useStudio((s) => [...s.open, ...s.others].some((p) => p.changed && p.challenge === name));
  const progress = progressText(entry, solved, started), indent = n === undefined ? '' : 'pl-10', Title = n === undefined ? 'h3' : 'h2';
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 sm:gap-x-8 gap-y-1.5 py-4 border-b border-rule last:border-b-0">
      <div className="sm:row-span-2 flex flex-col gap-1 min-w-0">
        <Title className="m-0 text-[18px] font-bold flex gap-2 [overflow-wrap:anywhere]">{n !== undefined && <span className="w-8 shrink-0 font-normal text-ink-3">{n}.</span>}{spec.title}</Title>
        <p className={`m-0 ${indent} text-[12.5px] text-ink-3 flex flex-wrap items-center gap-x-3`}>
          <span>{spec.topic}</span><span>{spec.level}</span>
          {remove && <button onClick={remove} className="h-6 text-ink-2 underline underline-offset-3 decoration-1 hover:text-ink">Remove<span className="sr-only"> {spec.title}</span></button>}
        </p>
      </div>
      <ChallengeLink name={name} className="h-10 px-4 inline-flex items-center justify-self-end rounded-lg bg-plate text-plate-ink no-underline font-semibold text-[13.5px] hover:bg-plate-2 whitespace-nowrap">Open<span className="sr-only"> {spec.title}</span></ChallengeLink>
      {progress && ( // under the button, or on a phone, which has no room there, under the topic
        <span className={`col-span-2 sm:col-span-1 sm:col-start-2 ${indent} sm:pl-0 flex items-center sm:justify-end gap-1 text-[12.5px] text-ink-2`}>{solved && <Check size={14} strokeWidth={2.4} aria-hidden="true" className="text-ink" />}{progress}</span>
      )}
    </li>
  );
}

const LIST = 'm-0 p-0 list-none border-y-2 border-ink';

/** The challenges that the learner has from files, and the way to open another one. */
function FromFiles() {
  const fromFiles = useStudio((s) => s.fromFiles), router = useRouter();
  const input = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null);
  const entries = [...fromFiles].sort((a, b) => a.spec.title.localeCompare(b.spec.title, 'en', { numeric: true }));
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const open = async (file: File) => {
    if (!await useStudio.getState().openFile(file) || !here.current) return; // the learner can have gone to another page meanwhile
    focusContent();
    router.push('/');
  };
  return (
    <section aria-labelledby="files-h" className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 max-w-[68ch]">
        <h2 id="files-h" className="m-0 text-[24px] leading-tight font-bold tracking-[-0.01em]">From a file</h2>
        <p className="m-0 serif text-[16px] leading-[1.6] text-ink-2">An instructor can give you a challenge as a file whose name ends with .toml. It works like those above, and this browser keeps it until you remove it.</p>
      </div>
      {entries.length > 0 && (
        <ul aria-label="Challenges from files" className={LIST}>
          {entries.map((entry) => <Row key={nameOf(entry.spec)} entry={entry} remove={() => { flushSync(() => useStudio.getState().removeChallenge(nameOf(entry.spec))); button.current!.focus(); }} />)}
        </ul>
      )}
      <button ref={button} onClick={() => input.current!.click()} className="self-start h-9 px-3 rounded-lg border border-edge bg-sheet text-[13px] text-ink hover:border-ink-3">Open a challenge file…</button>
      {/* Every kind of file: some systems would not let anybody choose a .toml file. The same one can be chosen again */}
      <input ref={input} type="file" aria-label="Challenge file" hidden onChange={({ target }) => { const chosen = target.files?.[0]; target.value = ''; if (chosen) void open(chosen); }} />
    </section>
  );
}

export default function PracticePage() {
  const { challenges, challengeSets, language } = useIsa();
  const solved = useStudio((s) => s.solved);
  const entries = challengeSets.find((s) => s.id === SET)!.challenges.map((id) => challenges.find((c) => c.spec.id === id)!);
  const done = entries.filter(({ spec }) => solved[nameOf(spec)]).length;

  return (
    <Page>
      <div className="max-w-[900px] mx-auto px-5 md:px-8 py-8 flex flex-col gap-8">
        <header className="flex flex-col gap-3 max-w-[68ch]">
          <p className="m-0 text-[13.5px]"><Link href="/learn">← Learn</Link></p>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.02em]">Practice</h1>
          <p className="m-0 serif text-[18px] leading-[1.6] text-ink-2">Short tasks in {language.name}, the easiest first. Each test sets registers or memory, or types at the console, and Check compares what your program leaves behind. If a test fails, step through it and watch where it goes wrong.</p>
          <p className="m-0 text-[13.5px] text-ink-2">{done > 0 && `${done} of ${entries.length} solved. `}Your programs and what you have solved are kept in this browser only.</p>
        </header>
        <ol aria-label="Challenges" className={LIST}>
          {entries.map((entry, i) => <Row key={entry.spec.id} entry={entry} n={i + 1} />)}
        </ol>
        <FromFiles />
      </div>
    </Page>
  );
}
