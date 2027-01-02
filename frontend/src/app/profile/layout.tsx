import type { Metadata } from 'next';

// The page is a client component, which cannot name itself
export const metadata: Metadata = {
  title: 'Run profile',
  description: 'Where the cycles of a MIPS program go: cycles per instruction, stalls, flushes, branch prediction, cache misses, and the lines that cost the most.',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
