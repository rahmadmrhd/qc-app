import { openSearchPanel } from '@codemirror/search';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { trapEditorEscape } from '../lib/cm-search';
import {
  baseExtensions,
  editingExtensions,
  followAppTheme,
  isDarkTheme,
  navigationExtensions,
} from '../lib/cm-setup';
import type { CodeLanguage } from '../lib/language';
import { EditorToolbar } from './editor-toolbar';

export interface CodeEditorProps {
  value: string;
  onChange?: (value: string) => void;
  language: CodeLanguage;
  readOnly?: boolean;
  /** Nama aksesibel area teks. */
  label: string;
  /** Ctrl+S di dalam editor; tanpa ini pintasan itu dibiarkan ke peramban. */
  onSave?: () => void;
}

/**
 * Editor kode berbasis CodeMirror 6 (dimuat malas lewat `CodeEditor`). Terkendali: perubahan `value` dari luar
 * (muat ulang berkas) menggantikan isi tanpa memanggil `onChange`.
 */
export default function CodeEditorImpl({
  value,
  onChange,
  language,
  readOnly = false,
  label,
  onSave,
}: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  // Isi terkini untuk membangun ulang editor (ganti bahasa/readOnly) tanpa kehilangan teks.
  const valueRef = useRef(value);
  valueRef.current = value;
  // Penggantian isi dari luar tidak boleh dilaporkan balik sebagai suntingan pengguna.
  const applyingExternal = useRef(false);

  // Ganti bahasa/readOnly = bangun ulang editor dengan isi terkini; teks sendiri disinkronkan efek di bawah.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `label` sengaja tidak memicu pembangunan ulang
  useEffect(() => {
    if (!host.current) return;
    const theme = new Compartment();
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: valueRef.current,
        extensions: [
          ...baseExtensions(language, readOnly),
          ...navigationExtensions(),
          ...(readOnly ? [] : editingExtensions()),
          theme.of(EditorView.darkTheme.of(isDarkTheme())),
          EditorView.contentAttributes.of({ 'aria-label': label }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !applyingExternal.current) {
              onChangeRef.current?.(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    const stopFollowing = followAppTheme(theme, [view]);
    const releaseEscape = trapEditorEscape([view]);
    // Dipasang di akar editor, bukan di keymap, agar juga berlaku dari panel cari dan isian baris.
    const saveShortcut = (event: KeyboardEvent) => {
      const save = onSaveRef.current;
      const modified = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
      if (!save || !modified || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      save();
    };
    view.dom.addEventListener('keydown', saveShortcut);
    return () => {
      view.dom.removeEventListener('keydown', saveShortcut);
      releaseEscape();
      stopFollowing();
      view.destroy();
      viewRef.current = null;
    };
  }, [language, readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      applyingExternal.current = true;
      try {
        view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
      } finally {
        applyingExternal.current = false;
      }
    }
  }, [value]);

  return (
    <div className="min-w-0 space-y-1">
      <EditorToolbar
        onSearch={() => {
          if (viewRef.current) openSearchPanel(viewRef.current);
        }}
      />
      <div
        ref={host}
        data-slot="code-editor"
        className="max-h-[70vh] min-h-48 overflow-auto rounded-lg border [&_.cm-editor]:min-h-48"
      />
    </div>
  );
}
