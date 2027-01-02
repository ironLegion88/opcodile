import type { Metadata } from 'next';
import Link from 'next/link';
import Page from '@/components/shell/Page';

export const metadata: Metadata = { title: 'Page not found', alternates: {} };

const BUTTON = 'h-10 px-4 inline-flex items-center rounded-lg border border-edge bg-sheet text-ink no-underline text-[13.5px] font-semibold hover:border-ink-3 hover:bg-paper';

/** What every address shows that leads to no page. The host sends it with status 404. */
export default function NotFound() {
  return (
    <Page>
      <div className="max-w-[900px] mx-auto px-5 md:px-8 py-8 flex flex-col gap-3">
        <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.02em]">Page not found</h1>
        <p className="m-0 max-w-[60ch] serif text-[18px] leading-[1.6] text-ink-2">There is no page at this address. It may have a typing error, or come from an old link. Your programs are still in this browser.</p>
        <p className="m-0 mt-3 flex flex-wrap gap-2">
          <Link href="/" className={BUTTON}>Open Code</Link>
          <Link href="/learn" className={BUTTON}>Open Learn</Link>
        </p>
      </div>
    </Page>
  );
}
