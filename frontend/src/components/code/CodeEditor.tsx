'use client';

import Editor, { loader, type Monaco, type OnMount } from '@monaco-editor/react';

// Served from /public/monaco (copied from node_modules by scripts/copy-monaco.mjs), never a CDN.
loader.config({ paths: { vs: `${process.env.NEXT_PUBLIC_BASE_PATH}/monaco/vs` } });
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { mnemonicOf, referenceOf } from '@/isa/derive';
import type { IsaModule } from '@/isa/types';
import { programModel, type ProgramModel } from '@/lib/models';
import type { DocId } from '@/lib/documents';
import { useIsa, useStudio, isLive, lineForAddress, shownProgram, takeFormerId } from '@/lib/store';

type Ed = Parameters<OnMount>[0];
const languagesReady = new Set<string>();
/** The models of the open programs. They stay when the page is left, and with them what Undo can take back. */
const programs = new Map<DocId, {
  model: ProgramModel;
  /** The line of the next instruction that the editor has scrolled to. It does so once, and then leaves the learner where they go. */
  revealed: number | null;
}>();
/** Forgets the programs that are not open any more. */
const dropClosed = (open: { id: DocId }[]) => {
  for (const [id, { model }] of programs) if (!open.some((o) => o.id === id)) { programs.delete(id); model.model.dispose(); }
};
/** How many editors there are: each drops the closed programs itself, once it shows another one. */
let editors = 0;
// On the other pages too: the draft for a challenge is opened again under the same id, and Undo must not bring back what was deleted
useStudio.subscribe((now, before) => { if (!editors && now.open !== before.open) dropClosed(now.open); });

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function defineThemes(monaco: Monaco) {
  const mk = (base: 'vs' | 'vs-dark') => {
    const c = (n: string) => cssVar(n).replace('#', '');
    return {
      base, inherit: true,
      rules: [
        { token: 'comment', foreground: c('--ink-3'), fontStyle: 'italic' },
        { token: 'keyword', foreground: c('--ink'), fontStyle: 'bold' },
        { token: 'type.identifier', foreground: c('--ink'), fontStyle: 'bold' },
        { token: 'variable', foreground: c('--control') },
        { token: 'number', foreground: c('--ink-2') },
        { token: 'string', foreground: c('--ink-2'), fontStyle: 'italic' },
        { token: 'directive', foreground: c('--ink-2'), fontStyle: 'bold' },
        { token: 'identifier', foreground: c('--ink') },
        { token: 'delimiter', foreground: c('--ink-3') },
      ],
      colors: {
        'editor.background': cssVar('--sheet'),
        'editor.foreground': cssVar('--ink'),
        'editorLineNumber.foreground': cssVar('--ink-3'),
        'editorLineNumber.activeForeground': cssVar('--ink'),
        'editor.lineHighlightBackground': '#00000000',
        'editor.lineHighlightBorder': cssVar('--rule'),
        'editorCursor.foreground': cssVar('--control'),
        // Not darker: a comment on it has just enough contrast
        'editor.selectionBackground': cssVar('--control') + '1f',
        'editor.inactiveSelectionBackground': cssVar('--control') + '14',
        // The other places of the word at the cursor, or of the selected text: outlined, because a ground would make them fainter
        ...Object.fromEntries(['selectionHighlight', 'wordHighlight', 'wordHighlightStrong', 'wordHighlightText'].flatMap((mark) =>
          [[`editor.${mark}Background`, '#00000000'], [`editor.${mark}Border`, cssVar('--edge')]])),
        // A match in the text: the other colours are too faint on it
        'editor.findMatchForeground': cssVar('--ink'),
        'editor.findMatchHighlightForeground': cssVar('--ink'),
        'editorGutter.background': cssVar('--sheet'),
        'editorIndentGuide.background1': cssVar('--rule'),
        'editorWidget.background': cssVar('--paper'),
        'editorWidget.foreground': cssVar('--ink'),
        'editorWidget.border': cssVar('--rule-2'),
        // The text boxes to find and replace, and of the list of commands
        'input.background': cssVar('--sheet'),
        'input.foreground': cssVar('--ink'),
        'input.border': cssVar('--edge'),
        'input.placeholderForeground': cssVar('--ink-3'),
        'editorHoverWidget.background': cssVar('--paper'),
        'editorHoverWidget.border': cssVar('--rule-2'),
        'editorError.foreground': cssVar('--correction'),
        'scrollbarSlider.background': cssVar('--rule-2') + '99',
        'scrollbarSlider.hoverBackground': cssVar('--ink-3') + '99',
      },
    };
  };
  const dark = document.documentElement.dataset.theme === 'dark';
  monaco.editor.defineTheme('plate', mk(dark ? 'vs-dark' : 'vs'));
}

/** Teaches the editor a language: its colours, its comments, and what registers and instructions are when the pointer rests on them. */
function setupLanguage(monaco: Monaco, { language, table, registers: { gpr } }: IsaModule) {
  const { id, comment, tokens } = language;
  if (languagesReady.has(id)) return;
  languagesReady.add(id);
  const reference = new Map(referenceOf(table).map((r) => [r.mn, r]));
  monaco.languages.register({ id });
  monaco.languages.setMonarchTokensProvider(id, tokens);
  monaco.languages.setLanguageConfiguration(id, { comments: { lineComment: comment } });
  monaco.languages.registerHoverProvider(id, {
    provideHover(model, position) {
      const word = model.getWordAtPosition(position);
      const line = model.getLineContent(position.lineNumber);
      if (word) {
        // A sign in front of a register's name is no part of the word for the editor
        const upTo = line.slice(0, word.endColumn - 1);
        const register = Object.entries(gpr.names).find(([, name]) => name.endsWith(word.word) && upTo.endsWith(name));
        if (register) return { contents: [{ value: `**${register[1]}** · register ${register[0]}` }, { value: gpr.roles[Number(register[0])] }] };
      }
      const mnemonic = mnemonicOf(line, language), ref = mnemonic && reference.get(mnemonic.name);
      if (!ref) return null;
      const startCol = mnemonic.at + 1, endCol = startCol + mnemonic.name.length;
      if (position.column < startCol || position.column > endCol) return null;
      return {
        range: new monaco.Range(position.lineNumber, startCol, position.lineNumber, endCol),
        contents: [
          { value: `\`${ref.syntax}\` · ${ref.format === 'pseudo' ? 'pseudo-instruction' : ref.format + '-format'}` },
          { value: ref.does + (ref.note ? `\n\n${ref.note}` : '') },
        ],
      };
    },
  });
}

export default function CodeEditor() {
  const isa = useIsa();
  const doc = useStudio((s) => s.doc);
  const open = useStudio((s) => s.open);
  const source = useStudio((s) => s.source);
  const problems = useStudio((s) => s.problems);
  const breakpoints = useStudio((s) => s.breakpoints);
  const theme = useStudio((s) => s.theme);
  const edRef = useRef<Ed | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const shownRef = useRef<DocId | null>(null);
  const decoRef = useRef<string[]>([]);
  const actionsRef = useRef<{ dispose: () => void }[]>([]);
  // The editor loads after the first render; what is drawn in it has to wait, and then be drawn once
  const [mounted, setMounted] = useState(false);

  const pcLine = useStudio((s) => (s.sim && isLive(s) && s.sim.state !== 'finished' ? lineForAddress(shownProgram(s).result, s.sim.pc) : null));

  /** Has the program of the store in the editor, where the learner left it. Typing has changed the model already. */
  const showProgram = (editor: Ed, monaco: Monaco) => {
    const now = useStudio.getState(), was = takeFormerId(now.doc); // not older than what was typed since
    const same = was === undefined ? undefined : programs.get(was);
    if (same && !programs.has(now.doc)) {
      programs.set(now.doc, same);
      programs.delete(was!);
      if (shownRef.current === was) shownRef.current = now.doc;
    }
    let program = programs.get(now.doc);
    if (!program) {
      const model = programModel(monaco, isa.language.id, now.source, now.breakpoints, (text, lines) => useStudio.getState().setSource(text, lines));
      programs.set(now.doc, program = { model, revealed: null });
    }
    program.model.update(now.source, now.breakpoints); // what has happened on other pages, or in the margin
    if (shownRef.current !== now.doc) {
      if (shownRef.current !== null) programs.get(shownRef.current)?.model.leave(editor);
      program.model.show(editor);
      shownRef.current = now.doc;
      decoRef.current = []; // they were in the other model
    }
    dropClosed(now.open);
  };

  const onMount: OnMount = (editor, monaco) => {
    edRef.current = editor;
    monacoRef.current = monaco;
    editors++;
    editor.layout(); // it was made while hidden: without its height, every line would seem to be out of sight
    const unused = editor.getModel(); // the wrapper always makes an empty model
    showProgram(editor, monaco);
    unused?.dispose();
    // The list of errors takes its room from the editor: the line that somebody is typing must not end up behind it
    let { height } = editor.getLayoutInfo();
    editor.onDidLayoutChange((now) => {
      const before = height, line = editor.getPosition()?.lineNumber;
      height = now.height;
      if (!line || height >= before || !editor.hasTextFocus()) return;
      const top = editor.getTopForLineNumber(line) - editor.getScrollTop();
      if (top >= 0 && top < before) editor.revealLine(line, monaco.editor.ScrollType.Immediate);
    });
    editor.onMouseDown((e) => {
      const t = e.target.type;
      if ((t === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN || t === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS) && e.target.position) {
        useStudio.getState().toggleBreakpoint(e.target.position.lineNumber);
      }
    });
    // In the editor's list of commands (F1) too. F5 and F10 go to the page, which has the run controls
    const { KeyCode, KeyMod } = monaco, Chord = KeyMod.CtrlCmd | KeyCode.KeyK;
    const press = (key: string, shiftKey = false) => () => window.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey }));
    const goTo = (by: number) => () => {
      const { open, doc: front, show } = useStudio.getState(), at = open.findIndex((o) => o.id === front);
      if (open.length > 1) show(open[(at + by + open.length) % open.length].id);
    };
    const actions: [id: string, label: string, keys: number[], run: () => void][] = [
      ['breakpoint', 'Breakpoint on This Line', [KeyCode.F9], () => {
        const p = editor.getPosition();
        if (p) useStudio.getState().toggleBreakpoint(p.lineNumber);
      }],
      ['run', 'Run, Continue or Pause', [KeyCode.F5], press('F5')],
      ['step', 'Step One Instruction', [KeyCode.F10], press('F10')],
      ['step-back', 'Step Back', [KeyMod.Shift | KeyCode.F10], press('F10', true)],
      ['next-program', 'Next Program', [KeyMod.chord(Chord, KeyCode.PageDown)], goTo(1)],
      ['previous-program', 'Previous Program', [KeyMod.chord(Chord, KeyCode.PageUp)], goTo(-1)],
      ['close-program', 'Close This Program', [], () => useStudio.getState().close()],
    ];
    actionsRef.current = actions.map(([id, label, keybindings, run]) => editor.addAction({ id: `opcodile.${id}`, label, keybindings, run }));
    document.fonts?.ready.then(() => monaco.editor.remeasureFonts());
    setMounted(true);
  };

  // theme follows the page
  useEffect(() => {
    const m = monacoRef.current;
    if (!m) return;
    defineThemes(m);
    m.editor.setTheme('plate');
  }, [theme]);

  // Before the wrapper's own cleanup, which takes the editor away
  useLayoutEffect(() => () => {
    if (edRef.current) editors--;
    if (edRef.current && shownRef.current !== null) programs.get(shownRef.current)?.model.leave(edRef.current);
    for (const action of actionsRef.current) action.dispose(); // they do not go with the editor
  }, []);

  useEffect(() => {
    if (mounted) showProgram(edRef.current!, monacoRef.current!);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the function reads the store
  }, [doc, open, source, breakpoints, mounted]);

  // The next instruction. The breakpoints are in the model
  useEffect(() => {
    const ed = edRef.current, m = monacoRef.current;
    if (!ed || !m) return;
    decoRef.current = ed.deltaDecorations(decoRef.current, pcLine ? [
      { range: new m.Range(pcLine, 1, pcLine, 1), options: { isWholeLine: true, className: 'pc-line', glyphMarginClassName: 'pc-glyph', glyphMarginHoverMessage: { value: 'Next instruction (PC)' }, stickiness: 1 } },
      { range: new m.Range(pcLine, 1, pcLine, 1000), options: { inlineClassName: 'pc-text', stickiness: 1 } },
    ] : []);
    const program = programs.get(doc);
    if (!program) return;
    if (pcLine && pcLine !== program.revealed) ed.revealLineInCenterIfOutsideViewport(pcLine);
    program.revealed = pcLine;
  }, [doc, breakpoints, pcLine, mounted]);

  // A line that something else on the page leads to
  const lineAsked = useStudio((s) => s.lineAsked);
  useEffect(() => {
    const ed = edRef.current, model = ed?.getModel();
    if (lineAsked === null || !mounted || !ed || !model) return;
    useStudio.setState({ lineAsked: null });
    const lineNumber = Math.min(lineAsked, model.getLineCount());
    ed.setPosition({ lineNumber, column: model.getLineFirstNonWhitespaceColumn(lineNumber) || 1 });
    ed.revealLineInCenterIfOutsideViewport(lineNumber);
    ed.focus();
  }, [lineAsked, mounted]);

  // assembler errors as squiggles
  useEffect(() => {
    const ed = edRef.current, m = monacoRef.current;
    const model = ed?.getModel();
    if (!m || !model) return;
    m.editor.setModelMarkers(model, 'asm', problems.filter((p) => p.line && p.line > 0).map((p) => ({
      startLineNumber: p.line!, endLineNumber: p.line!, startColumn: 1, endColumn: model.getLineMaxColumn(Math.min(p.line!, model.getLineCount())),
      message: p.message, severity: m.MarkerSeverity.Error,
    })));
  }, [doc, problems, mounted]);

  return (
    <Editor
      theme="plate"
      // The model is ours, with its text and its view: the wrapper must not fill, remember or dispose of it
      keepCurrentModel
      saveViewState={false}
      beforeMount={(m) => { setupLanguage(m, isa); defineThemes(m); }}
      onMount={onMount}
      loading={<div className="h-full grid place-items-center text-ink-3 text-[13px]">Opening the editor…</div>}
      options={{
        fontFamily: '"Atkinson Hyperlegible Mono", ui-monospace, Consolas, monospace',
        fontSize: 14,
        lineHeight: 24,
        glyphMargin: true,
        lineNumbersMinChars: 3,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        renderFinalNewline: 'on', // on Linux the editor would dim the number of an empty last line
        acceptSuggestionOnEnter: 'off', // Enter always ends the line; Tab takes a word from the list
        renderLineHighlight: 'line',
        overviewRulerLanes: 0,
        hideCursorInOverviewRuler: true,
        padding: { top: 12, bottom: 12 },
        smoothScrolling: true,
        automaticLayout: true,
        tabSize: 4,
        fontLigatures: false,
        guides: { indentation: false },
        scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
      }}
    />
  );
}
