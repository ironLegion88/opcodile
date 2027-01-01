'use client';

import { NumberField, SelectField } from '@/components/ui/Fields';
import { useStudio } from '@/lib/store';
import { sameCache } from '@/lib/timing';
import type { ConfigPatch, SimConfig } from '@/lib/types';

const PREDICTORS: { value: SimConfig['predictor']; label: string }[] = [
  { value: 'not-taken', label: 'Always not taken' },
  { value: 'taken', label: 'Always taken' },
  { value: '1bit', label: '1-bit history' },
  { value: '2bit', label: '2-bit saturating' },
];
const BRANCH_STAGES = (['ID', 'EX', 'MEM'] as const).map((s) => ({ value: s, label: s }));

const set = (c: ConfigPatch) => useStudio.getState().setConfig(c);

/** What differs in the settings that the numbers were counted with from those shown. */
function before(was: SimConfig, now: SimConfig): string[] {
  const name = (p: SimConfig['predictor']) => PREDICTORS.find((o) => o.value === p)?.label.toLowerCase() ?? p;
  return [
    was.forwarding !== now.forwarding && `forwarding ${was.forwarding ? 'on' : 'off'}`,
    was.predictor !== now.predictor && `branch predictor ${name(was.predictor)}`,
    was.branch_stage !== now.branch_stage && `branches resolved in ${was.branch_stage}`,
    was.ex_cycles?.multiply !== now.ex_cycles?.multiply && `integer multiply in ${was.ex_cycles?.multiply} cycles`,
    was.ex_cycles?.divide !== now.ex_cycles?.divide && `integer divide in ${was.ex_cycles?.divide} cycles`,
    !sameCache(was, now, 'l1d') && 'another L1 data cache',
    !sameCache(was, now, 'l1i') && 'another L1 instruction cache',
  ].filter((s) => s !== false);
}

/** What the timing of the pipeline depends on, apart from the caches. A setting that the simulator does not have is left out. */
export default function PipelineSettings() {
  const cfg = useStudio((s) => s.sim?.config), was = useStudio((s) => s.sim?.counted_with);
  if (!cfg) return null;
  const differs = was ? before(was, cfg) : [];
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
      <label className="inline-flex items-center gap-2 h-9 text-[13.5px] cursor-pointer">
        <input type="checkbox" checked={cfg.forwarding} onChange={(e) => void set({ forwarding: e.target.checked })} className="w-4 h-4 accent-[var(--plate)]" />
        Forwarding
      </label>
      <SelectField label="Branch predictor" value={cfg.predictor} options={PREDICTORS} onChange={(predictor) => void set({ predictor })} />
      {cfg.branch_stage && <SelectField label="Branches resolved in" value={cfg.branch_stage} options={BRANCH_STAGES} onChange={(branch_stage) => void set({ branch_stage })} />}
      {cfg.ex_cycles && (
        <>
          <div className="w-40"><NumberField label="Integer multiply, in cycles" value={cfg.ex_cycles.multiply} min={1} max={100} onChange={(multiply) => set({ ex_cycles: { multiply } })} /></div>
          <div className="w-40"><NumberField label="Integer divide, in cycles" value={cfg.ex_cycles.divide} min={1} max={100} onChange={(divide) => set({ ex_cycles: { divide } })} /></div>
        </>
      )}
      {differs.length > 0 && ( // as wide as the settings, and no wider
        <p className="m-0 w-0 min-w-full text-[13px] text-ink-2"><span className="font-semibold">Counted with the settings before:</span> {differs.join(', ')}. The new ones apply from the next load or reset.</p>
      )}
    </div>
  );
}
