// Serve the Monaco editor from this app instead of a CDN, so the editor
// works offline and on hosts that block third-party scripts.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const monaco = join(root, 'node_modules', 'monaco-editor');
const from = join(monaco, 'min', 'vs');
const to = join(root, 'public', 'monaco', 'vs');

if (!existsSync(from)) {
  console.warn('[copy-monaco] monaco-editor is not installed; run npm install first.');
  process.exit(0);
}
if (!existsSync(join(to, 'loader.js'))) {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true });
  console.log('[copy-monaco] copied Monaco into public/monaco/vs');
}
for (const file of ['LICENSE', 'ThirdPartyNotices.txt']) copyFileSync(join(monaco, file), join(to, '..', file));

// The list of commands (F1) is a tree inside Monaco, which gives each row the level it has in the tree. For a screen reader the
// list is a list box, whose options have no level, so the rows must not name one. Monaco 0.58 and VS Code still do it.
const editor = join('editor', 'editor.main.js');
const LEVEL = /(getAriaLevel:([\w$]+)\.accessibilityProvider&&\2\.accessibilityProvider\.getAriaLevel\?[^?:]+:)(([\w$]+)=>\4\.depth)(?=[,}])/g;
let found = 0;
const corrected = readFileSync(join(from, editor), 'utf8').replace(LEVEL, (_, before, tree, level) => {
  found++;
  return `${before}${tree}.accessibilityProvider?.getWidgetRole?.()==="listbox"?()=>{}:${level}`;
});
if (found !== 1) {
  console.error(`[copy-monaco] found ${found} places instead of one where Monaco gives the rows of a tree their level: see whether this version still needs the correction.`);
  process.exit(1);
}
writeFileSync(join(to, editor), corrected);
