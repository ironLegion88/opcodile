import { CircleAlert, Info } from 'lucide-react';

export const NOTICE_BUTTON = 'h-8 px-3 -my-1 shrink-0 rounded-lg border border-edge bg-sheet text-[12.5px] font-semibold hover:border-ink-3 hover:bg-paper';

/** A line above the page. */
export function Notice({ kind, text, children }: { kind: 'error' | 'info'; text: string; children: React.ReactNode }) {
  return (
    <div role="alert" className={`flex items-start gap-3 px-5 py-2.5 border-b text-[13.5px] ${kind === 'error' ? 'bg-correction-tint border-correction/30 text-ink' : 'bg-control-tint border-control/25 text-ink'}`}>
      {kind === 'error' ? <CircleAlert size={17} className="text-correction mt-0.5 shrink-0" /> : <Info size={17} className="text-control mt-0.5 shrink-0" />}
      <p className="flex-1 min-w-0 [overflow-wrap:anywhere]">{text}</p>
      {children}
    </div>
  );
}

/** Puts the keyboard focus on the page when the button that has it is about to go. */
export const focusContent = () => document.getElementById('content')?.focus({ preventScroll: true });
