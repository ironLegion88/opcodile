import type { Metadata } from 'next';

// The page is a client component, which cannot name itself
export const metadata: Metadata = {
  title: 'Practice',
  description: 'Small MIPS assembly programs to write, each with tests that run in the browser and say what went wrong, from registers and loops to procedures, hazards and caches.',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
