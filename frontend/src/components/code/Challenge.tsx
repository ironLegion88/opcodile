'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, ChevronRight, X } from 'lucide-react';
import { challengeOf, isaOf } from '@/isa';
import { nameOf, type ChallengeEntry, type Costs } from '@/isa/challenge';
import { costText, goalLines, machineText, measuredTest, messageParts, RESULT, testLines, testsText, verdict } from '@/lib/challenge';
import { downloadProgram } from '@/lib/download';
import type { TestResult } from '@/lib/engine';
import { withResult } from '@/lib/saved-file';
import Sideways from '@/components/ui/Sideways';
import { challengeIn, useStudio } from '@/lib/store';
import ChallengeLink from './ChallengeLink';

const BUTTON = 'h-8 px-3 rounded-lg border border-edge bg-sheet text-[12.5px] text-ink hover:border-ink-3 hover:bg-paper';
const CODE = 'font-mono text-[0.88em] bg-figure px-1 rounded';
const PROSE = 'serif text-[15.5px] leading-[1.55] text-ink max-w-[68ch]';

/** A text with code in backquotes. */
const Marked = ({ text }: { text: string }) => text.split('`').map((part, i) => (i % 2 ? <code key={i} className={CODE}>{part}</code> : <Fragment key={i}>{part}</Fragment>));

/** What a check says about a test. The lines that it names lead to those of the program. */
const Message = ({ result }: { result: TestResult }) => messageParts(result).map(({ text, code, line }, i) => (code ? <code key={i} className={CODE}>{text}</code>
  : line ? <button key={i} onClick={() => useStudio.getState().goToLine(line)} className="text-control underline underline-offset-3 decoration-1">{text}</button>
    : <Fragment key={i}>{text}</Fragment>));

/** The task: paragraphs, and lists of the lines that begin with "- ". */
function Brief({ text }: { text: string }) {
  return (
    <div className={`${PROSE} flex flex-col gap-2`}>
      {text.trim().split(/\n\s*\n/).map((paragraph, i) => {
        const lines = paragraph.split('\n'), items = lines.filter((l) => l.startsWith('- ')), words = lines.filter((l) => !l.startsWith('- ')).join(' ');
        return (
          <Fragment key={i}>
            {words && <p className="m-0"><Marked text={words} /></p>}
            {items.length > 0 && <ul className="m-0 pl-5 list-disc">{items.map((item, n) => <li key={n}><Marked text={item.slice(2)} /></li>)}</ul>}
          </Fragment>
        );
      })}
    </div>
  );
}

function Values({ label, lines }: { label: string; lines: string[] }) {
  return lines.length > 0 && (
    <div className="contents">
      <dt className="text-[12px] text-ink-3 leading-[1.6]">{label}</dt>
      <dd className="m-0 min-w-0 mono text-[12.5px] leading-[1.55] text-ink [overflow-wrap:anywhere]">{lines.map((l, i) => <span key={i} className="block whitespace-pre-wrap">{l}</span>)}</dd>
    </div>
  );
}

interface TestProps { entry: ChallengeEntry; at: number; result: TestResult | undefined; open: boolean; toggle: () => void }

function Test({ entry: { spec, timing }, at, result, open, toggle }: TestProps) {
  const chosen = useStudio((s) => s.test === at), busy = useStudio((s) => s.busy);
  const test = spec.test[at], bad = result?.status === 'failed' || result?.status === 'goal-missed';
  const { given, typed, expected, printed } = testLines(spec, test), secret = test.hidden && !bad;
  return (
    <li data-test={at} className="border-t border-rule first:border-t-0">
      <button onClick={toggle} aria-expanded={open} className="w-full min-h-9 py-1.5 flex items-start gap-x-2 text-left text-[13px] hover:bg-figure rounded">
        <ChevronRight size={14} aria-hidden="true" className={`mt-[3px] shrink-0 text-ink-3 ${open ? 'rotate-90' : ''}`} />
        <span className={`w-[104px] shrink-0 flex items-center gap-1 font-semibold ${bad ? 'text-correction' : result?.status === 'passed' ? 'text-ink' : 'font-normal text-ink-3'}`}>
          {result?.status === 'passed' && <Check size={14} strokeWidth={2.4} aria-hidden="true" />}
          {bad && <X size={14} strokeWidth={2.4} aria-hidden="true" />}
          {RESULT[result?.status ?? 'not-built']}
        </span>
        <span className="flex-1 min-w-0 text-ink">{test.name}</span>
        {result?.costs && <span className="shrink-0 mono text-[12px] leading-[19px] text-ink-2">{costText(result.costs, timing !== null)}</span>}
      </button>
      {open && (
        <div className="pl-[22px] pb-3 flex flex-col items-start gap-2">
          {result?.message && <p className="m-0 text-[13.5px] text-ink [overflow-wrap:anywhere]"><Message result={result} /></p>}
          {secret ? <p className="m-0 text-[13px] text-ink-2">You see its values if it fails.</p> : (
            <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
              <Values label="Given" lines={given} />
              <Values label="Typed" lines={typed} />
              <Values label="Expected" lines={expected} />
              {printed !== null && <Values label="Expected output" lines={printed.replace(/\n$/, '').split('\n')} />}
              <Values label="Goal" lines={goalLines(spec, test)} />
            </dl>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <button onClick={() => void useStudio.getState().stepThrough(at)} aria-disabled={busy || undefined} className={`${BUTTON} aria-disabled:opacity-50`}>Step through this test</button>
            {chosen && <span className="flex-1 min-w-[200px] text-[12.5px] text-ink-2">Run, Step and Reset start from it. 0xBAD… marks a register that nobody has set.</span>}
          </div>
        </div>
      )}
    </li>
  );
}

/** The solutions that come with a challenge, for who has solved it: what each costs, below what their own does, and its text. */
function Solutions({ entry: { spec, timing, costs, solutions }, own }: { entry: ChallengeEntry; own: Costs | undefined }) {
  const [open, setOpen] = useState<readonly number[]>([]);
  const row = (name: string, cost: Costs) => (
    <>
      <span className="flex-1 min-w-0 text-ink">{name}</span>
      <span className="shrink-0 mono text-[12px] leading-[19px] text-ink-2">{costText(cost, timing !== null)}</span>
    </>
  );
  const ROW = 'w-full min-h-9 py-1.5 flex items-start gap-x-2 text-left text-[13px]';
  return (
    <div className="flex flex-col">
      <p id="solutions-h" className="m-0 mb-1.5 text-[12.5px] text-ink-2">Solutions, and what they cost in the test “{spec.test[measuredTest(spec)].name}”</p>
      <ul aria-labelledby="solutions-h" className="m-0 p-0 list-none border-y border-rule">
        {own && <li data-own className={`${ROW} pl-[22px]`}>{row('Yours', own)}</li>}
        {spec.solution?.map(({ file, name, about }, i) => {
          const source = solutions[i], shown = open.includes(i);
          return (
            <li key={file} className="border-t border-rule first:border-t-0">
              {source === null && !about ? <div className={`${ROW} pl-[22px]`}>{row(name, costs[i])}</div> : (
                <button onClick={() => setOpen(shown ? open.filter((o) => o !== i) : [...open, i])} aria-expanded={shown} className={`${ROW} hover:bg-figure rounded`}>
                  <ChevronRight size={14} aria-hidden="true" className={`mt-[3px] shrink-0 text-ink-3 ${shown ? 'rotate-90' : ''}`} />
                  {row(name, costs[i])}
                </button>
              )}
              {shown && (
                <div className="pl-[22px] pb-3 flex flex-col gap-2">
                  {about && <p className="m-0 text-[13.5px] text-ink"><Marked text={about} /></p>}
                  {source !== null && (
                    <div className="min-w-0 p-3 rounded-lg border border-rule bg-sheet">
                      <Sideways label={`Program: ${name}`} rest="the program"><pre className="m-0 w-max mono text-[12.5px] leading-[1.6] text-ink">{source.trimEnd()}</pre></Sideways>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The next challenge of the same set, or null after the last one. */
function nextOf(name: string): ChallengeEntry | null {
  const [isa, id] = name.split('/'), set = isaOf(isa).challengeSets.find((s) => s.challenges.includes(id));
  const next = set?.challenges[set.challenges.indexOf(id) + 1];
  return next === undefined ? null : challengeOf(`${isa}/${next}`);
}

/**
 * The challenge that the program in the editor is for: its task, its tests and what they say. `beside`: it shares its
 * height with the editor, so that it scrolls by itself.
 */
export default function Challenge({ beside }: { beside: boolean }) {
  const name = useStudio((s) => s.challenge), doc = useStudio((s) => s.doc), entry = useStudio((s) => (s.challenge === null ? null : challengeIn(s, s.challenge)));
  return entry && <Section key={doc} name={name!} entry={entry} beside={beside} />;
}

function Section({ name, entry, beside }: { name: string; entry: ChallengeEntry; beside: boolean }) {
  const { spec, timing } = entry;
  const checked = useStudio((s) => s.checked), solved = useStudio((s) => s.solved[name]), own = useStudio((s) => s.own);
  const hints = useStudio((s) => s.hints), folded = useStudio((s) => s.folded), chosen = useStudio((s) => s.test);
  const edited = useStudio((s) => !!s.checked && s.checked.source !== s.source);
  const { check, setFolded, showHint, startAgain } = useStudio.getState();
  const body = useRef<HTMLDivElement>(null), head = useRef<HTMLHeadingElement>(null);
  const asked = useRef<number | null>(null); // the hint that gets the focus: its button can be gone by then
  const results = checked?.results ?? [], running = !!checked?.running, run = checked && !running ? checked.run : null;
  const failed = results.findIndex((r) => r.status !== 'passed'), guide = isaOf(spec.isa).guides.find((g) => g.id === spec.guide);
  const allHints = spec.hints ?? [], next = solved ? nextOf(name) : null;

  // What the learner opened or closed holds until there are other results
  const [toggled, setToggled] = useState<{ run: number | null; rows: Record<number, boolean> }>({ run, rows: {} });
  const first = run === null ? chosen : failed;
  const isOpen = (at: number) => (toggled.run === run ? toggled.rows[at] : undefined) ?? at === first;
  const toggle = (at: number) => setToggled({ run, rows: { ...(toggled.run === run && toggled.rows), [at]: !isOpen(at) } });

  // A long task must not hide what its check says. Only where the section scrolls by itself: the page stays where it is
  const seen = useRef(run);
  useEffect(() => {
    if (run === seen.current) return;
    seen.current = run;
    // From the test that failed to the way to a hint, or from the idea to what the program costs
    const el = body.current, find = (what: string) => el?.querySelector<HTMLElement>(what);
    const from = find(failed < 0 ? '[data-solved]' : `[data-test="${failed}"]`), to = find(failed < 0 ? '[data-own]' : '[data-hint]') ?? from;
    if (run === null || !beside || !el || !from || !to) return;
    // No further than it must, so that as much of the task as can be stays in view
    const end = Math.min(to.offsetTop + to.offsetHeight, from.offsetTop + el.clientHeight - 24) + 12;
    if (end > el.scrollTop + el.clientHeight) el.scrollTop = end - el.clientHeight;
    else if (from.offsetTop < el.scrollTop) el.scrollTop = from.offsetTop - 12;
  }, [run, failed, beside]);

  const said = run === null ? null : verdict(spec, results);
  return (
    <section aria-labelledby="challenge-h" className={`flex flex-col min-w-0 bg-paper border-b border-rule ${beside ? 'max-h-1/2 short:max-h-none' : ''}`}>
      <div className="shrink-0 flex items-center gap-2 pl-2 pr-4 py-2">
        <button onClick={() => setFolded(!folded)} aria-expanded={!folded} aria-label="Task and tests" title={folded ? 'Show the task and the tests' : 'Show only the title'}
          className="h-8 w-8 shrink-0 grid place-items-center rounded-lg text-ink-2 hover:bg-figure hover:text-ink">
          <ChevronDown size={17} strokeWidth={1.8} className={folded ? '-rotate-90' : ''} />
        </button>
        <h2 ref={head} tabIndex={-1} id="challenge-h" className="m-0 min-w-0 text-[16px] font-bold"><span className="sr-only">Challenge: </span>{spec.title}</h2>
        {solved && <span className="shrink-0 flex items-center gap-1 text-[12.5px] text-ink-2"><Check size={14} strokeWidth={2.4} aria-hidden="true" className="text-ink" />Solved</span>}
        <span className="flex-1" />
        <button onClick={running ? undefined : () => void check()} aria-disabled={running || undefined} className={`${BUTTON} shrink-0 font-semibold px-4 aria-disabled:opacity-50`}>Check</button>
      </div>
      <div className="shrink-0 pl-4 sm:pl-12 pr-4 text-[13px] text-ink-2">
        {/* Where the section scrolls by itself, it scrolls to the result; elsewhere that can be off the screen */}
        <p role="status" className={`m-0 pb-2.5 empty:pb-0 ${beside && !folded ? '[@media(min-height:500px)]:sr-only' : ''}`}>{running ? 'Checking…' : said}</p>
      </div>
      {!folded && (
        <div ref={body} className={`relative pl-4 sm:pl-12 pr-4 pb-4 flex flex-col gap-3 ${beside ? 'min-h-0 overflow-y-auto short:overflow-visible' : ''}`}>
          <Brief text={spec.brief} />
          {timing && <p className="m-0 text-[13px] text-ink-2 max-w-[75ch]">Cycles are counted with {machineText(timing)}.</p>}
          <p className="m-0 flex flex-wrap gap-x-3 text-[12.5px] text-ink-3">
            <span>{spec.topic}</span><span>{spec.level}</span>
            {guide && <Link href={`/learn#${guide.id}`}>Guide: {guide.title}</Link>}
            <Link href="/practice">All challenges</Link>
          </p>
          <div className="flex flex-col">
            <p id="tests-how" className="m-0 mb-1.5 text-[12.5px] text-ink-2"><Marked text={testsText(spec)} /></p>
            {edited && !running && <p className="m-0 mb-1.5 text-[12.5px] text-ink-2">You have changed the program since this check.</p>}
            <ol aria-label="Tests" aria-describedby="tests-how" className="m-0 p-0 list-none border-y border-rule">
              {spec.test.map((t, at) => <Test key={t.name} entry={entry} at={at} result={results[at]} open={isOpen(at)} toggle={() => toggle(at)} />)}
            </ol>
          </div>
          {hints > 0 && (
            <ol aria-label="Hints" className={`m-0 pl-5 list-decimal flex flex-col gap-1 ${PROSE}`}>
              {allHints.slice(0, hints).map((hint, i) => <li key={i} tabIndex={-1} ref={(el) => { if (el && asked.current === i) { asked.current = null; el.focus(); } }}><Marked text={hint} /></li>)}
            </ol>
          )}
          {(run === null ? hints > 0 : failed >= 0) && hints < allHints.length && (
            <button data-hint onClick={() => { asked.current = hints; showHint(); }} className={`${BUTTON} self-start`}>{hints ? `Next hint (${hints + 1} of ${allHints.length})` : 'Show a hint'}</button>
          )}
          {solved && (
            <div data-solved className="flex flex-col gap-1">
              <p className={`m-0 ${PROSE}`}><Marked text={spec.teaches} /></p>
              {next && (
                <p className="m-0 text-[13px]">Next: <ChallengeLink name={nameOf(next.spec)}>{next.spec.title}</ChallengeLink></p>
              )}
            </div>
          )}
          {/* What was measured with another version of the tests is not to be compared */}
          {solved && spec.solution && <Solutions entry={entry} own={(solved.version ?? spec.version) < spec.version ? undefined : solved.costs} />}
          {run !== null && !edited && results.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <button onClick={() => { const { fileName, source } = useStudio.getState(); downloadProgram(fileName, withResult(source, entry, results)); }} className={BUTTON}>Save result</button>
              <span className="flex-1 min-w-[200px] text-[12.5px] text-ink-2">A file to hand in: your program, and what this check said about it. Anyone can edit it, so it proves nothing by itself.</span>
            </div>
          )}
          {own && <button onClick={() => { head.current?.focus(); startAgain(); }} className={`${BUTTON} self-start`}>Start over</button>}
        </div>
      )}
    </section>
  );
}
