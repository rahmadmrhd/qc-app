import { simplifySelection } from '@codemirror/commands';
import {
  closeSearchPanel,
  gotoLine,
  openSearchPanel,
  search,
  searchKeymap,
  searchPanelOpen,
} from '@codemirror/search';
import { EditorState, type Extension, Prec } from '@codemirror/state';
import { type EditorView, getDialog, keymap } from '@codemirror/view';

/** Teks bawaan CodeMirror (panel cari, isian baris, lipatan) dalam bahasa Indonesia. */
const PHRASES: Record<string, string> = {
  Find: 'Cari',
  Replace: 'Ganti',
  next: 'berikutnya',
  previous: 'sebelumnya',
  all: 'semua',
  'match case': 'huruf besar/kecil',
  'by word': 'kata utuh',
  regexp: 'regexp',
  replace: 'ganti',
  'replace all': 'ganti semua',
  close: 'Tutup',
  'Go to line': 'Ke baris',
  go: 'Lompat',
  'current match': 'hasil saat ini',
  'on line': 'di baris',
  'replaced match on line $': 'hasil di baris $ diganti',
  'replaced $ matches': '$ hasil diganti',
  'Fold line': 'Lipat baris',
  'Unfold line': 'Buka lipatan',
  'Folded lines': 'Baris dilipat',
  'Unfolded lines': 'Lipatan dibuka',
  to: 'sampai',
  'folded code': 'kode terlipat',
  unfold: 'buka lipatan',
};

const GOTO_LINE_DIALOG = 'cm-goto-line';

/** Ctrl+H: panel cari dengan fokus di kolom ganti (kolom itu tak ada pada tampilan baca saja). */
function openReplace(view: EditorView): boolean {
  openSearchPanel(view);
  view.dom.querySelector<HTMLInputElement>('.cm-search input[name="replace"]')?.focus();
  return true;
}

/** Pencarian, ganti, dan ke nomor baris (spek 2026-12-05 §5.7), untuk editor dan perbandingan. */
export function searchExtensions(): Extension[] {
  return [
    EditorState.phrases.of(PHRASES),
    search({ top: true }),
    // `searchKeymap` memakai Ctrl+G untuk "hasil berikutnya"; di sini Ctrl+G = ke nomor baris.
    Prec.high(
      keymap.of([
        { key: 'Mod-g', run: gotoLine, scope: 'editor search-panel', preventDefault: true },
        { key: 'Mod-h', run: openReplace, scope: 'editor search-panel', preventDefault: true },
      ]),
    ),
    keymap.of(searchKeymap),
  ];
}

/** Memakai Escape untuk menutup yang sedang terbuka di editor; `false` = tak ada, Escape diteruskan. */
function consumeEscape(view: EditorView, target: Node): boolean {
  const goto = getDialog(view, GOTO_LINE_DIALOG);
  if (goto) {
    // Isiannya menutup sendiri bila Escape datang dari dalamnya; dari tempat lain ditutup lewat tombolnya.
    if (!goto.dom.querySelector('form')?.contains(target)) {
      goto.dom.querySelector<HTMLButtonElement>('.cm-dialog-close')?.click();
    }
    return true;
  }
  if (searchPanelOpen(view.state)) {
    closeSearchPanel(view);
    view.focus();
    return true;
  }
  if (view.state.selection.ranges.length > 1) return simplifySelection(view);
  return false;
}

/**
 * Dialog (Radix) menangkap Escape di `document` pada fase capture, jadi editor harus mendahuluinya di `window`:
 * Escape menutup panel cari, isian baris, atau kursor tambahan lebih dulu, tanpa ikut menutup dialog. Mengembalikan
 * fungsi pelepas.
 */
export function trapEditorEscape(views: readonly EditorView[]): () => void {
  const handle = (event: KeyboardEvent) => {
    const { target } = event;
    if (event.key !== 'Escape' || !(target instanceof Node)) return;
    const view = views.find((each) => each.dom.contains(target));
    if (view && consumeEscape(view, target)) event.preventDefault();
  };
  window.addEventListener('keydown', handle, true);
  return () => window.removeEventListener('keydown', handle, true);
}
