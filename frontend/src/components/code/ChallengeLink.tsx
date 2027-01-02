'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { focusContent } from '@/components/shell/Notice';
import { challengeAddress } from '@/isa';
import { useStudio } from '@/lib/store';

/**
 * Opens a challenge on Code. It has the address that others can use, but the page reads that only when it starts, so a
 * click opens the challenge itself. With Ctrl, Shift and the like the browser opens the address somewhere else.
 */
export default function ChallengeLink({ name, className, children }: { name: string; className?: string; children: React.ReactNode }) {
  const router = useRouter();
  return (
    <Link href={challengeAddress(name)} prefetch={false} className={className} onClick={(e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      focusContent(); // on Code, this link goes with the challenge before
      if (useStudio.getState().openChallenge(name)) router.push('/');
    }}>{children}</Link>
  );
}
