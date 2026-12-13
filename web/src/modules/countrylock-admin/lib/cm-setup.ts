import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { json } from '@codemirror/lang-json';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  foldService,
  HighlightStyle,
  StreamLanguage,
  type StreamParser,
  syntaxHighlighting,
} from '@codemirror/language';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { highlightSelectionMatches } from '@codemirror/search';
import { type Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { hiddenCharPattern } from '@shared/countrylock-bundle';
import { braceFold, routerOsBraceFold } from './brace-fold';
import { searchExtensions } from './cm-search';
import type { CodeLanguage } from './language';

/** Penyorot skrip RouterOS (`.rsc`): komentar `#`, string, variabel `$x`, `{placeholder}`, jalur menu `/ip ...`, `kunci=`. */
const routerOsParser: StreamParser<unknown> = {
  name: 'routeros',
  languageData: { commentTokens: { line: '#' } },
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.peek() === '#') {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.eat('"')) {
      let escaped = false;
      for (let next = stream.next(); next != null; next = stream.next()) {
        if (next === '"' && !escaped) break;
        escaped = !escaped && next === '\\';
      }
      return 'string';
    }
    if (stream.match(/^\{[A-Za-z0-9_]+\}/)) return 'atom';
    if (stream.match(/^\$[A-Za-z0-9_]+/)) return 'variableName';
    if (stream.match(/^\/[A-Za-z0-9_\-/]*/)) return 'keyword';
    if (stream.match(/^[A-Za-z][A-Za-z0-9_-]*(?==)/)) return 'propertyName';
    if (stream.match(/^\d+(\.\d+)*/)) return 'number';
    stream.next();
    return null;
  },
};

/** Warna sintaks memakai token tema aplikasi (terang/gelap otomatis), bukan palet tetap. */
const highlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--muted-foreground)', fontStyle: 'italic' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--success-text)' },
  { tag: [tags.keyword, tags.operatorKeyword], color: 'var(--info-text)' },
  { tag: [tags.number, tags.bool, tags.atom], color: 'var(--warning-text)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--foreground)', fontWeight: '600' },
  {
    tag: [tags.variableName, tags.definition(tags.variableName)],
    color: 'var(--destructive-text)',
  },
  { tag: tags.invalid, color: 'var(--destructive-text)' },
]);

const theme = EditorView.theme({
  '&': {
    color: 'var(--foreground)',
    backgroundColor: 'var(--background)',
    fontSize: '13px',
  },
  '.cm-content': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
  '.cm-gutters': {
    backgroundColor: 'var(--muted)',
    color: 'var(--muted-foreground)',
    border: 'none',
  },
  '.cm-activeLine': { backgroundColor: 'color-mix(in oklab, var(--muted) 60%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--accent)' },
  '&.cm-focused': { outline: '2px solid var(--ring)' },
  '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '.cm-panels': { backgroundColor: 'var(--muted)', color: 'var(--foreground)' },
  '.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-textfield': {
    backgroundColor: 'var(--background)',
    border: '1px solid var(--border)',
    borderRadius: '6px',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--background)',
    border: '1px solid var(--border)',
    borderRadius: '6px',
  },
  // Di layar sentuh: sasaran sentuh cukup besar dan isian 16px agar peramban ponsel tidak memperbesar halaman.
  '@media (pointer: coarse)': {
    '.cm-textfield': { fontSize: '16px', minHeight: '44px' },
    '.cm-button': { fontSize: '14px', minHeight: '44px' },
    '.cm-panel.cm-search [name=close], .cm-dialog-close': { minWidth: '44px', minHeight: '44px' },
  },
  '.cm-searchMatch': {
    backgroundColor: 'color-mix(in oklab, var(--warning-text) 30%, transparent)',
  },
  '.cm-searchMatch-selected': {
    backgroundColor: 'color-mix(in oklab, var(--warning-text) 55%, transparent)',
  },
  '.cm-selectionMatch': {
    backgroundColor: 'color-mix(in oklab, var(--success-text) 20%, transparent)',
  },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'color-mix(in oklab, var(--success-text) 25%, transparent)',
    outline: '1px solid var(--success-text)',
  },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--muted)',
    border: '1px solid var(--border)',
    color: 'var(--muted-foreground)',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'color-mix(in oklab, var(--info-text) 30%, transparent)',
  },
});

function languageExtension(language: CodeLanguage): Extension {
  if (language === 'json') return json();
  if (language === 'sh') return [StreamLanguage.define(shell), foldService.of(braceFold)];
  if (language === 'rsc') {
    return [StreamLanguage.define(routerOsParser), foldService.of(routerOsBraceFold)];
  }
  return [];
}

/** Ekstensi dasar bersama editor dan diff: tema, sorotan, bahasa, pencarian, dan perilaku baca-saja. */
export function baseExtensions(language: CodeLanguage, readOnly: boolean): Extension[] {
  return [
    theme,
    syntaxHighlighting(highlightStyle),
    languageExtension(language),
    lineNumbers(),
    // Karakter tersembunyi tampil sebagai tanda, juga pada skrip yang sudah tersimpan (spek 2026-12-04 §7.10).
    highlightSpecialChars({ addSpecialChars: hiddenCharPattern() }),
    EditorView.lineWrapping,
    searchExtensions(),
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    // Teks baca-saja tetap dapat difokus agar pencarian dan pintasannya jalan.
    ...(readOnly
      ? [EditorView.contentAttributes.of({ 'aria-readonly': 'true', tabindex: '0' })]
      : []),
  ];
}

/** Bantuan menjelajah di editor: pasangan kurung, kemunculan teks terpilih, dan lajur lipat blok. */
export function navigationExtensions(): Extension[] {
  return [bracketMatching(), highlightSelectionMatches(), foldGutter(), keymap.of(foldKeymap)];
}

/** Ekstensi khusus penyunting (riwayat undo, kursor, pintasan). */
export function editingExtensions(): Extension[] {
  return [
    history(),
    drawSelection(),
    EditorState.allowMultipleSelections.of(true),
    EditorView.clickAddsSelectionRange.of((event) => event.altKey),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
  ];
}

/** Gelap/terang mengikuti kelas `dark` di `<html>` (ditulis `modules/theme`). */
export function isDarkTheme(): boolean {
  return document.documentElement.classList.contains('dark');
}

/**
 * Menyelaraskan mode gelap bawaan CodeMirror (warna gutter/diff bawaannya) dengan tema aplikasi lewat `compartment`;
 * mengembalikan fungsi pelepas pengamat.
 */
export function followAppTheme(compartment: Compartment, views: readonly EditorView[]): () => void {
  const apply = () => {
    const effect = compartment.reconfigure(EditorView.darkTheme.of(isDarkTheme()));
    for (const view of views) view.dispatch({ effects: effect });
  };
  const observer = new MutationObserver(apply);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}
