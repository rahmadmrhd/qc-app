import { MergeView } from '@codemirror/merge';
import { openSearchPanel, searchPanelOpen } from '@codemirror/search';
import { Compartment } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { trapEditorEscape } from '../lib/cm-search';
import { baseExtensions, followAppTheme, isDarkTheme } from '../lib/cm-setup';
import type { CodeLanguage } from '../lib/language';
import { EditorToolbar } from './editor-toolbar';

export interface DiffViewProps {
  original: string;
  modified: string;
  language: CodeLanguage;
  /** Judul kolom kiri dan kanan untuk pembaca layar (mis. "Revisi 2" dan "Revisi 5"). */
  originalLabel: string;
  modifiedLabel: string;
}

/** Perbandingan dua isi berdampingan (CodeMirror merge), keduanya baca-saja. Dimuat malas lewat `DiffView`. */
export default function DiffViewImpl({
  original,
  modified,
  language,
  originalLabel,
  modifiedLabel,
}: DiffViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<MergeView | null>(null);

  useEffect(() => {
    if (!host.current) return;
    const theme = new Compartment();
    // Baris yang disembunyikan karena sama tidak ikut tersorot: begitu pencarian dibuka, semua baris ditampilkan.
    let expanded = false;
    const expandForSearch = EditorView.updateListener.of((update) => {
      if (expanded || !searchPanelOpen(update.state)) return;
      expanded = true;
      queueMicrotask(() => viewRef.current?.reconfigure({ collapseUnchanged: undefined }));
    });
    const side = (doc: string, label: string) => ({
      doc,
      extensions: [
        ...baseExtensions(language, true),
        expandForSearch,
        theme.of(EditorView.darkTheme.of(isDarkTheme())),
        EditorView.contentAttributes.of({ 'aria-label': label }),
      ],
    });
    const view = new MergeView({
      parent: host.current,
      a: side(original, originalLabel),
      b: side(modified, modifiedLabel),
      highlightChanges: true,
      gutter: true,
      collapseUnchanged: { margin: 3, minSize: 6 },
    });
    viewRef.current = view;
    const stopFollowing = followAppTheme(theme, [view.a, view.b]);
    const releaseEscape = trapEditorEscape([view.a, view.b]);
    return () => {
      releaseEscape();
      stopFollowing();
      view.destroy();
      viewRef.current = null;
    };
  }, [original, modified, language, originalLabel, modifiedLabel]);

  return (
    <div className="min-w-0 space-y-1">
      <EditorToolbar
        onSearch={() => {
          if (viewRef.current) openSearchPanel(viewRef.current.b);
        }}
      />
      <div
        ref={host}
        data-slot="diff-view"
        className="max-h-[70vh] overflow-auto rounded-lg border [&_.cm-editor]:min-h-24"
      />
    </div>
  );
}
