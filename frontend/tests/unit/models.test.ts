import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { editor } from 'monaco-editor';
import { difference, programModel } from '@/lib/models';

/** Monaco's own text models, without the editor around them, which needs a page. */
let monaco: Parameters<typeof programModel>[0];
beforeAll(async () => {
  const at = 'monaco-editor/esm/vs';
  const load = (path: string) => import(/* @vite-ignore */ `${at}/${path}`);
  const [{ TextModel }, { UndoRedoService }, { Event }] = await Promise.all([
    load('editor/common/model/textModel.js'), load('platform/undoRedo/common/undoRedoService.js'), load('base/common/event.js')]);
  const languages = { isRegisteredLanguageId: () => true, onDidRequestRichLanguageFeatures: Event.None, requestRichLanguageFeatures() {}, requestBasicLanguageFeatures() {}, languageIdCodec: { encodeLanguageId: () => 1, decodeLanguageId: () => 'x' }, onDidChange: Event.None };
  const configuration = { onDidChange: Event.None, getLanguageConfiguration: () => ({ getWordDefinition: () => /\w+/g }) };
  const undo = new UndoRedoService({}, {});
  monaco = {
    editor: {
      EndOfLineSequence: { LF: 0, CRLF: 1 }, TrackedRangeStickiness: { NeverGrowsWhenTypingAtEdges: 1 },
      // As on Windows
      createModel: (text: string) => new TextModel(text, 'x', { ...TextModel.DEFAULT_CREATION_OPTIONS, defaultEOL: 2, bracketPairColorizationOptions: { enabled: false } }, null, undo, languages, configuration,
        { createInstance: (C: new (...a: unknown[]) => unknown, ...a: unknown[]) => new C(...a, {}, languages, configuration) }),
    },
  } as never;
});

const FIVE = 'l1\nl2\nl3\nl4\nl5';
function open(source = FIVE, breakpoints: number[] = []) {
  const onEdit = vi.fn<(text: string, lines: number[]) => void>(), program = programModel(monaco, 'x', source, breakpoints, onEdit), { model } = program;
  const marks = () => model.getAllDecorations().filter((d) => d.options.glyphMarginClassName === 'bp-glyph').map((d) => d.range.startLineNumber).sort((a, b) => a - b);
  /** Types at the start of a line. */
  const type = (line: number, text: string) => {
    model.pushStackElement();
    model.pushEditOperations([], [{ range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 }, text }], () => null);
  };
  return { ...program, onEdit, marks, type, undo: () => { (model as unknown as { undo(): void }).undo(); } };
}

describe('the part that differs', () => {
  it('is as small as it can be', () => {
    for (const [a, b, from, to, text] of [
      ['', '', 0, 0, ''], ['', 'abc', 0, 0, 'abc'], ['abc', '', 0, 3, ''], ['abc', 'axc', 1, 2, 'x'], ['aaa', 'aa', 2, 3, ''], ['aa', 'aaa', 2, 2, 'a'], ['abab', 'ab', 2, 4, ''],
    ] as const) expect(difference(a, b), `${a} ${b}`).toEqual({ from, to, text });
  });

  it('does not cut a character in two', () => {
    for (const [a, b] of [['x😀y', 'x😁y'], ['😀', '😁'], ['a😀', 'a'], ['𝄞', '😞'], ['😀😀', '😀'], ['\u{1F600}', '\u{1F200}']]) {
      const { from, to, text } = difference(a, b);
      expect(a.slice(0, from) + text + a.slice(to)).toBe(b);
      for (const part of [a.slice(0, from), a.slice(from, to), a.slice(to), text]) expect(part.isWellFormed(), `${a} ${b}`).toBe(true);
    }
  });
});

describe('the model of a program', () => {
  it('reports what is typed, with the breakpoints on the lines they have moved to', () => {
    const { type, undo, onEdit, marks } = open(FIVE, [4, 2]);
    type(3, 'new\n');
    expect(onEdit.mock.calls).toEqual([['l1\nl2\nnew\nl3\nl4\nl5', [2, 5]]]);
    undo();
    expect(onEdit).toHaveBeenLastCalledWith(FIVE, [2, 4]);
    expect(marks()).toEqual([2, 4]);
  });

  it('has one kind of line end, also where the browser would take another', () => {
    for (const source of ['one line', 'a\r\nb\rc\n']) {
      const { model, type, onEdit, update } = open(source);
      update(source, []);
      expect(onEdit).not.toHaveBeenCalled();
      type(1, 'first\n');
      expect(onEdit.mock.calls[0][0]).toBe(`first\n${source.replace(/\r\n?/g, '\n')}`);
      expect(model.getEOL()).toBe('\n');
    }
  });

  it('takes over another text without reporting it, and Undo takes that back in one step', () => {
    const { model, type, undo, onEdit, update } = open();
    type(1, 'mine\n');
    onEdit.mockClear();
    update('l1\nl2 changed\nl3\nl4\nl5\nl6', []);
    expect(model.getValue()).toBe('l1\nl2 changed\nl3\nl4\nl5\nl6');
    expect(onEdit).not.toHaveBeenCalled();
    undo();
    expect(onEdit.mock.calls).toEqual([[`mine\n${FIVE}`, []]]);
    undo();
    expect(model.getValue()).toBe(FIVE);
  });

  it('makes one step of a run of changes from elsewhere, which ends at a pause and at a change made here', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { model, type, undo, update } = open('a');
      const runOf = (text: string) => { for (const c of text) { update(model.getValue() + c, []); vi.advanceTimersByTime(300); } };
      const taken = () => { undo(); return model.getValue(); };
      runOf(' one');
      vi.advanceTimersByTime(5000);
      runOf(' two');
      type(1, 'mine ');
      runOf(' three');
      expect(model.getValue()).toBe('mine a one two three');
      expect([taken(), taken(), taken(), taken()]).toEqual(['mine a one two', 'a one two', 'a one', 'a']);
      runOf('!?');
      expect(taken()).toBe('a');
      type(1, 'mine ');
      runOf('!');
      undo(); undo();
      runOf('?'); // just after an Undo: the step that is now the last one stays as it is
      expect(taken()).toBe('a');
    } finally { vi.useRealTimers(); }
  });

  it('leaves the breakpoints where they are when a text changes after them, and after Undo too', () => {
    const { undo, onEdit, marks, update } = open(FIVE, [2, 4]);
    update(`${FIVE} changed`, [2, 4]);
    expect(marks()).toEqual([2, 4]);
    undo();
    expect(marks()).toEqual([2, 4]);
    expect(onEdit).toHaveBeenLastCalledWith(FIVE, [2, 4]);
  });

  it('marks the breakpoints that it is given', () => {
    const { marks, update, type, onEdit } = open(FIVE, [2]);
    update(FIVE, [1, 5]);
    expect(marks()).toEqual([1, 5]);
    update('other\ntext', [2]);
    expect(marks()).toEqual([2]);
    update('other\ntext', []);
    expect(marks()).toEqual([]);
    type(1, 'x');
    expect(onEdit).toHaveBeenLastCalledWith('xother\ntext', []);
  });

  it('shows the program where it was left', () => {
    const { model, show, leave } = open(), view = { a: 'view' } as unknown as editor.ICodeEditorViewState;
    let shown: unknown = null;
    const ed = { setModel: vi.fn((m: unknown) => { shown = m; }), getModel: () => shown, saveViewState: () => view, restoreViewState: vi.fn() };
    leave(ed as never); // it shows something else
    show(ed as never);
    expect(shown).toBe(model);
    expect(ed.restoreViewState).not.toHaveBeenCalled();
    leave(ed as never);
    show(ed as never);
    expect(ed.restoreViewState).toHaveBeenCalledWith(view);
  });
});
