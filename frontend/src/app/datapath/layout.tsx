import type { Metadata } from 'next';

// The page is a client component, which cannot name itself
export const metadata: Metadata = {
  title: 'Datapath',
  description: 'The single-cycle datapath and the five-stage pipeline of a MIPS processor, drawn live for each instruction of your program: control signals, hazards, stalls and forwarding.',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
