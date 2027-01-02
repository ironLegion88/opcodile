'use client';

import { hex } from '@/lib/format';
import { statement } from '@/isa/derive';
import { useIsa } from '@/lib/store';
import { useMachine } from '@/lib/useMachine';

/**
 * The instruction at the PC, or the one that stopped the program, set at display size: hierarchy by scale.
 * It is as high for every instruction, so that what stands below does not move at a step: a long one is set smaller
 * instead of in two lines, and there is room for the longest meaning and for the line with the address.
 */
export default function NextInstruction() {
  const { formatName, rtl, language } = useIsa();
  const { decoded, pc, pcLine, sourceLines, sim, ended } = useMachine();
  const asWritten = pcLine ? statement(sourceLines[pcLine - 1] ?? '', language).replace(/\s+/g, ' ') : null;
  const expanded = decoded && asWritten && asWritten.split(/[\s,]+/)[0] !== decoded.mnemonic;
  const stopped = ended && sim?.state === 'error';

  let heading: React.ReactNode;
  let sub: React.ReactNode;
  if (decoded) {
    heading = asWritten || decoded.text;
    sub = stopped ? <span className="text-correction">{sim?.error}</span> : rtl(decoded);
  } else if (stopped) {
    heading = 'Stopped';
    sub = sim?.error;
  } else if (ended) {
    heading = 'Finished';
    sub = `The program ran ${sim?.steps ?? 'all its'} instructions. Step back to revisit any of them, or reset to run again.`;
  } else {
    heading = 'No program loaded';
    sub = `Write ${language.name} in the editor or pick an example, then press Step or Run.`;
  }

  return (
    <div className="@container flex flex-col gap-1 min-w-0">
      {/* A character of the mono face is 0.63 of its size wide. Smaller than 18 pixels it would not be a heading any more */}
      <h1 style={{ '--characters': decoded ? (asWritten || decoded.text).length : undefined } as React.CSSProperties}
        className={`m-0 font-semibold tracking-[-0.01em] leading-(--display-line) break-words ${decoded ? 'mono text-[max(18px,min(var(--display),100cqw/(var(--characters)*0.63)))]' : 'text-[clamp(22px,2.2vw,30px)]'}`}>
        {decoded && <span className="sr-only">{stopped ? 'Stopped at' : 'Next instruction'}: </span>}{heading}
      </h1>
      <p className="m-0 text-[14.5px] text-ink-2 min-h-[2lh] @[600px]:min-h-[1lh]">
        {sub}
        {expanded && <span className="text-ink-3"> · assembled as <span className="mono">{decoded.text}</span></span>}
      </p>
      <p className="m-0 flex flex-wrap gap-x-3 text-[12.5px] text-ink-3 min-h-[1lh]">
        {decoded && (
          <>
            {pcLine && <span>line {pcLine}</span>}
            <span className="mono">{hex(pc)}</span>
            <span>{formatName(decoded)}</span>
            <span className="mono">{hex(decoded.word)}</span>
          </>
        )}
      </p>
    </div>
  );
}
