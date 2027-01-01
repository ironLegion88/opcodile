import type { Monaco } from '@monaco-editor/react';
import type { editor, IRange } from 'monaco-editor';
import { withLf } from './format';

// What the editor knows of a program: its text with the history for Undo, the marks of its breakpoints, and where the
// learner was in it. It belongs to the program and not to the editor, which goes whenever another page is opened.

/** The lines of the marks, or of a list of breakpoints, each once and in order. */
const inOrder = (lines: number[]) => [...new Set(lines)].sort((a, b) => a - b);

/** The part of a text that differs from another one, as offsets, and what stands there instead. Whole characters, also those of two units. */
export function difference(before: string, after: string): { from: number; to: number; text: string } {
  const shortest = Math.min(before.length, after.length);
  let start = 0, end = 0;
  while (start < shortest && before[start] === after[start]) start++;
  if (/[\uD800-\uDBFF]/.test(before[start - 1] ?? '')) start--;
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  if (end && /[\uDC00-\uDFFF]/.test(before[before.length - end])) end--;
  return { from: start, to: before.length - end, text: after.slice(start, after.length - end) };
}

export type ProgramModel = ReturnType<typeof programModel>;

/** Makes the model of a program from its text. `onEdit` hears of what the learner changes, Undo included, but not of `update`. */
export function programModel(
  monaco: Pick<Monaco, 'editor'>, language: string, source: string, breakpoints: number[], onEdit: (text: string, breakpoints: number[]) => void,
) {
  const model = monaco.editor.createModel(withLf(source), language);
  model.setEOL(monaco.editor.EndOfLineSequence.LF); // on Windows a text of one line would get \r\n
  let marks: string[] = [], view: editor.ICodeEditorViewState | null = null, updating = false;

  const markedLines = () => marks.flatMap((id) => model.getDecorationRange(id)?.startLineNumber ?? []);
  /** Without an owner, so that every editor of this model shows them. They move with their lines. */
  const mark = (lines: number[]) => {
    if (markedLines().join() === lines.join()) return;
    marks = model.deltaDecorations(marks, lines.map((line) => ({
      range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
      options: { description: 'breakpoint', glyphMarginClassName: 'bp-glyph', glyphMarginHoverMessage: { value: 'Breakpoint · click to remove' }, stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges },
    })));
  };
  mark(inOrder(breakpoints));
  model.onDidChangeContent(() => { if (!updating) onEdit(model.getValue(), inOrder(markedLines())); });

  return {
    model,

    /**
     * Takes over a text that was not typed here, as one step that Undo can take back. Only what differs is replaced:
     * otherwise every mark and the cursor would end up in the last line.
     */
    update(text: string, lines: number[]) {
      const before = model.getValue(), after = withLf(text);
      if (after !== before) {
        const { from, to, text: put } = difference(before, after), start = model.getPositionAt(from), end = model.getPositionAt(to);
        const range: IRange = { startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column };
        updating = true;
        try {
          model.pushStackElement();
          model.pushEditOperations([], [{ range, text: put }], () => null);
          model.pushStackElement();
        } finally { updating = false; }
      }
      mark(inOrder(lines));
    },

    /** Shows the program in an editor, where the learner left it. */
    show(ed: editor.ICodeEditor) {
      ed.setModel(model);
      if (view) ed.restoreViewState(view);
    },
    /** Remembers the cursor and the scroll position, before the editor shows something else or goes. */
    leave(ed: editor.ICodeEditor) {
      if (ed.getModel() === model) view = ed.saveViewState();
    },
  };
}
