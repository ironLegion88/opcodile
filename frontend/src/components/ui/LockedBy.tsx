'use client';

import { settingsFrom, useStudio } from '@/lib/store';

/** Says why the settings of the pipeline and the caches cannot be changed, while the machine holds a challenge that brings its own. */
export default function LockedBy() {
  const title = useStudio(settingsFrom);
  return title !== null && <p className="m-0 max-w-[70ch] text-[13.5px] text-ink">“{title}” is measured with these settings, so they stay as they are while the machine holds it. Run another program to change them.</p>;
}
