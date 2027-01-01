import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests of the code that needs no page: lib/ and the decoder. Pages are checked in Chrome (scripts/check-site.mjs).
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  oxc: { jsx: { runtime: 'automatic' } }, // tsconfig.json leaves JSX to Next.js
  // Monaco's files say import but are not marked as modules, so Node alone would not load them
  test: { server: { deps: { inline: [/monaco-editor/] } }, include: ['tests/unit/**/*.test.ts'], unstubGlobals: true, restoreMocks: true },
});
