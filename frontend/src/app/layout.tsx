import type { Metadata, Viewport } from 'next';
import './globals.css';
import AppShell from '@/components/shell/AppShell';
import { SITE } from '@/lib/site';

export const metadata: Metadata = {
  metadataBase: new URL(SITE), // previews of links need the picture's whole address
  title: { default: 'Opcodile, a MIPS32 simulator', template: '%s · Opcodile' },
  description: 'Write, assemble and run MIPS32 programs in the browser, and look inside: registers, datapath, pipeline, memory and caches, step by step.',
  // Each page is the original of all addresses that lead to it, such as those with an example or a challenge
  alternates: { canonical: './' },
  // The title and the description are those above or of the page; the picture is opengraph-image.png
  openGraph: { type: 'website', siteName: 'Opcodile' },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F6F7F5' },
    { media: '(prefers-color-scheme: dark)', color: '#14171C' },
  ],
};

const themeScript = `try{var q=new URLSearchParams(location.search).get('theme');var t=q||localStorage.getItem('mips-studio.theme');if(t!=='light'&&t!=='dark'){t='light'}document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme='light'}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
