'use client';

import { otherRun, useStudio } from '@/lib/store';

/** Says whose values these are, while the machine still has the run of another program than the one in the editor. */
export default function OtherRun({ className = '' }: { className?: string }) {
  const text = useStudio(otherRun);
  return text && <p className={`m-0 max-w-[70ch] text-[13.5px] text-ink ${className}`}><b className="font-semibold">{text}</b> Run this program to see its own values.</p>;
}
