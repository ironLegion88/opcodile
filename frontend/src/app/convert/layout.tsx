import type { Metadata } from 'next';

// The page is a client component, which cannot name itself
export const metadata: Metadata = {
  title: 'Convert',
  description: 'Turn MIPS assembly language into machine code and back, and read the bit fields of each instruction.',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
