'use client';

import Link from 'next/link';
import { Check } from 'lucide-react';
import ChallengeLink from '@/components/code/ChallengeLink';
import Page from '@/components/shell/Page';
import { progressText } from '@/lib/challenge';
import { useIsa, useStudio } from '@/lib/store';

/** The set that this page lists. Others have pages of their own. */
const SET = 'practice';

export default function PracticePage() {
  const { challenges, challengeSets, language } = useIsa();
  const solved = useStudio((s) => s.solved), open = useStudio((s) => s.open), others = useStudio((s) => s.others);
  const started = new Set([...open, ...others].filter((p) => p.changed).map((p) => p.challenge));
  const entries = challengeSets.find((s) => s.id === SET)!.challenges.map((id) => challenges.find((c) => c.spec.id === id)!);
  const done = entries.filter(({ spec }) => solved[`${spec.isa}/${spec.id}`]).length;

  return (
    <Page>
      <div className="max-w-[900px] mx-auto px-5 md:px-8 py-8 flex flex-col gap-8">
        <header className="flex flex-col gap-3 max-w-[68ch]">
          <p className="m-0 text-[13.5px]"><Link href="/learn">← Learn</Link></p>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.02em]">Practice</h1>
          <p className="m-0 serif text-[18px] leading-[1.6] text-ink-2">Short tasks in {language.name}, the easiest first. You write the program, and Check runs it on the values of each test. If one fails, step through it and watch where it goes wrong.</p>
          <p className="m-0 text-[13.5px] text-ink-2">{done > 0 && `${done} of ${entries.length} solved. `}Your programs and what you have solved are kept in this browser only.</p>
        </header>
        <ol aria-label="Challenges" className="m-0 p-0 list-none border-y-2 border-ink">
          {entries.map((entry, i) => {
            const { spec } = entry, name = `${spec.isa}/${spec.id}`, progress = progressText(entry, solved[name], started.has(name));
            return (
              <li key={spec.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 sm:gap-x-8 gap-y-1.5 py-4 border-b border-rule last:border-b-0">
                <div className="sm:row-span-2 flex flex-col gap-1 min-w-0">
                  <h2 className="m-0 text-[18px] font-bold flex gap-2"><span className="w-8 shrink-0 font-normal text-ink-3">{i + 1}.</span>{spec.title}</h2>
                  <p className="m-0 pl-10 text-[12.5px] text-ink-3 flex flex-wrap gap-x-3"><span>{spec.topic}</span><span>{spec.level}</span></p>
                </div>
                <ChallengeLink name={name} className="h-10 px-4 inline-flex items-center justify-self-end rounded-lg bg-plate text-plate-ink no-underline font-semibold text-[13.5px] hover:bg-plate-2 whitespace-nowrap">Open<span className="sr-only"> {spec.title}</span></ChallengeLink>
                {progress && ( // under the button, or on a phone, which has no room there, under the topic
                  <span className="col-span-2 sm:col-span-1 sm:col-start-2 pl-10 sm:pl-0 flex items-center sm:justify-end gap-1 text-[12.5px] text-ink-2">{solved[name] && <Check size={14} strokeWidth={2.4} aria-hidden="true" className="text-ink" />}{progress}</span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </Page>
  );
}
