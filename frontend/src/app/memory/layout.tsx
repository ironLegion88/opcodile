import type { Metadata } from 'next';

// The page is a client component, which cannot name itself
export const metadata: Metadata = {
  title: 'Memory',
  description: 'The memory of a running MIPS program word by word, and its L1 caches: hits, misses, tags, sets and replacement, with sizes and policies to try.',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
