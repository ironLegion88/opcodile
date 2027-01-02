import type { Metadata } from 'next';

// The page is a client component, which cannot name itself
export const metadata: Metadata = {
  title: 'Learn',
  description: 'MIPS assembly language with programs to run: a reference of instructions, directives and system calls, guides to the stack, the datapath and the console, and the differences from MARS.',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
