import { searchPanelOpen } from '@codemirror/search';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { ClFileDetailDto } from '@shared/contract';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { renderInRouter } from '@/test/render-in-router';
import CodeEditorImpl from './code-editor-impl';
import DiffViewImpl from './diff-view-impl';
import { FileEditorPage } from './file-editor-page';
import { ScriptDraftDialog } from './script-draft-dialog';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

describe('CodeEditorImpl (CodeMirror 6 di jsdom)', () => {
  test('menampilkan isi, memanggil onChange saat disunting, dan mengikuti value dari luar', async () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <CodeEditorImpl value="/ip arp print" onChange={onChange} language="rsc" label="Isi skrip" />,
    );
    const content = container.querySelector('.cm-content') as HTMLElement;
    expect(content.textContent).toBe('/ip arp print');
    expect(screen.getByLabelText('Isi skrip')).toBe(content);
    const view = EditorView.findFromDOM(
      container.querySelector('.cm-editor') as HTMLElement,
    ) as EditorView;
    act(() => view.dispatch({ changes: { from: 0, insert: '# ' } }));
    expect(onChange).toHaveBeenLastCalledWith('# /ip arp print');
    // Nilai dari luar menggantikan isi tanpa memanggil onChange lagi.
    onChange.mockClear();
    rerender(<CodeEditorImpl value="baru" onChange={onChange} language="rsc" label="Isi skrip" />);
    expect(content.textContent).toBe('baru');
    expect(onChange).not.toHaveBeenCalled();
  });

  test('readOnly: tidak dapat disunting', () => {
    const { container } = render(
      <CodeEditorImpl value="{}" language="json" label="Isi settings" readOnly />,
    );
    const content = container.querySelector('.cm-content') as HTMLElement;
    expect(content.getAttribute('contenteditable')).toBe('false');
  });
});

describe('DiffViewImpl (CodeMirror merge di jsdom)', () => {
  test('merender dua sisi baca-saja', () => {
    const { container } = render(
      <DiffViewImpl
        original="a\nb"
        modified="a\nc"
        language="text"
        originalLabel="Revisi 1"
        modifiedLabel="Revisi 2"
      />,
    );
    expect(screen.getByLabelText('Revisi 1')).toBeTruthy();
    expect(screen.getByLabelText('Revisi 2')).toBeTruthy();
    expect(container.querySelectorAll('.cm-editor')).toHaveLength(2);
  });
});

describe('karakter tersembunyi di editor dan beda (spek 2026-12-04 §7.10)', () => {
  const HIDDEN = 'a\u200Cb\u2060c\u202Ad';

  test('editor menampilkannya sebagai tanda', () => {
    const { container } = render(<CodeEditorImpl value={HIDDEN} language="rsc" label="Isi" />);
    expect(container.querySelectorAll('.cm-specialChar')).toHaveLength(3);
  });

  test('tampilan beda juga', () => {
    const { container } = render(
      <DiffViewImpl
        original={HIDDEN}
        modified={HIDDEN}
        language="text"
        originalLabel="A"
        modifiedLabel="B"
      />,
    );
    expect(container.querySelectorAll('.cm-specialChar').length).toBeGreaterThanOrEqual(6);
  });
});

const viewIn = (root: ParentNode = document.body): EditorView =>
  EditorView.findFromDOM(root.querySelector('.cm-editor') as HTMLElement) as EditorView;

/** Tekan tombol pada elemen; `true` = tindakan bawaan peramban dicegah. */
const press = (target: Element, key: string, keyCode: number, extra: KeyboardEventInit = {}) =>
  !fireEvent.keyDown(target, { key, keyCode, ...extra });
const ctrl = (target: Element, key: string, keyCode: number) =>
  press(target, key, keyCode, { ctrlKey: true });
const escapeOn = (target: Element) => press(target, 'Escape', 27);
const field = (name: string) =>
  document.querySelector<HTMLInputElement>(`.cm-editor input[name="${name}"]`);

describe('pintasan editor (spek 2026-12-05 §5.7)', () => {
  const show = (props: Partial<Parameters<typeof CodeEditorImpl>[0]> = {}) => {
    render(<CodeEditorImpl value=":put 1" language="rsc" label="Isi" {...props} />);
    return screen.getByLabelText('Isi');
  };

  test('Ctrl+F membuka panel cari berbahasa Indonesia', () => {
    const content = show();
    expect(ctrl(content, 'f', 70)).toBe(true);
    expect(field('search')?.getAttribute('aria-label')).toBe('Cari');
    expect(field('replace')?.getAttribute('aria-label')).toBe('Ganti');
    expect(screen.getByRole('button', { name: 'ganti semua' })).toBeTruthy();
  });

  test('Ctrl+H membuka panel dengan fokus di kolom ganti', () => {
    const content = show();
    expect(ctrl(content, 'h', 72)).toBe(true);
    expect(document.activeElement).toBe(field('replace'));
  });

  test('Ctrl+G membuka isian nomor baris, bukan hasil berikutnya', () => {
    const content = show();
    expect(ctrl(content, 'g', 71)).toBe(true);
    expect(document.querySelector('.cm-goto-line')?.textContent).toContain('Ke baris');
    expect(document.querySelector('.cm-goto-line button[type="submit"]')?.textContent).toBe(
      'Lompat',
    );
    expect(searchPanelOpen(viewIn().state)).toBe(false);
  });

  test('Ctrl+/ memberi dan mencabut tanda komentar pada skrip RouterOS', () => {
    const content = show();
    ctrl(content, '/', 191);
    expect(viewIn().state.doc.toString()).toBe('# :put 1');
    ctrl(content, '/', 191);
    expect(viewIn().state.doc.toString()).toBe(':put 1');
  });

  test('skrip shell dan RouterOS punya lajur lipat', () => {
    show({ value: 'a={\n}', language: 'sh' });
    expect(document.querySelector('.cm-foldGutter [title="Lipat baris"]')).toBeTruthy();
  });

  test('banyak kursor diizinkan dan Alt+klik menambah kursor', () => {
    show({ value: 'abc\ndef' });
    const view = viewIn();
    act(() =>
      view.dispatch({
        selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(4)]),
      }),
    );
    expect(view.state.selection.ranges).toHaveLength(2);
    const [adds] = view.state.facet(EditorView.clickAddsSelectionRange);
    expect(adds?.(new MouseEvent('mousedown', { altKey: true }))).toBe(true);
    expect(adds?.(new MouseEvent('mousedown'))).toBe(false);
  });

  test('Ctrl+S memanggil onSave sekali dan menahan "simpan halaman" peramban', () => {
    const onSave = vi.fn();
    const content = show({ onSave });
    expect(ctrl(content, 's', 83)).toBe(true);
    expect(onSave).toHaveBeenCalledTimes(1);
    // Juga dari dalam panel cari.
    ctrl(content, 'f', 70);
    expect(ctrl(field('search') as HTMLElement, 's', 83)).toBe(true);
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('baca saja: dapat difokus dan dicari, tanpa kolom ganti', () => {
    const content = show({ readOnly: true });
    expect(content.getAttribute('tabindex')).toBe('0');
    ctrl(content, 'f', 70);
    expect(field('search')).toBeTruthy();
    expect(field('replace')).toBeNull();
  });

  test('tombol Cari membuka panel; tombol Pintasan menampilkan daftarnya', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Cari' }));
    expect(searchPanelOpen(viewIn().state)).toBe(true);
    const toggle = screen.getByRole('button', { name: 'Pintasan' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(toggle);
    const list = screen.getByRole('list', { name: 'Daftar pintasan editor' });
    expect(within(list).getByText('Ctrl+Shift+K', { exact: false })).toBeTruthy();
    expect(within(list).getByText('simpan')).toBeTruthy();
    await userEvent.click(toggle);
    expect(screen.queryByRole('list', { name: 'Daftar pintasan editor' })).toBeNull();
  });

  test('perbandingan revisi dapat dicari, juga lewat tombol', async () => {
    render(
      <DiffViewImpl
        original="a"
        modified="b"
        language="text"
        originalLabel="Revisi 1"
        modifiedLabel="Revisi 2"
      />,
    );
    const left = screen.getByLabelText('Revisi 1');
    expect(left.getAttribute('tabindex')).toBe('0');
    ctrl(left, 'f', 70);
    expect(document.querySelectorAll('.cm-search')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Cari' }));
    expect(document.querySelectorAll('.cm-search')).toHaveLength(2);
  });
});

describe('Escape di editor dalam dialog', () => {
  const inDialog = () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Skrip</DialogTitle>
          <CodeEditorImpl value={'abc\ndef'} language="rsc" label="Isi" />
        </DialogContent>
      </Dialog>,
    );
    return { onOpenChange, content: screen.getByLabelText('Isi') };
  };

  test('menutup panel cari lebih dulu; Escape berikutnya baru menutup dialog', () => {
    const { onOpenChange, content } = inDialog();
    ctrl(content, 'f', 70);
    escapeOn(field('search') as HTMLElement);
    expect(searchPanelOpen(viewIn().state)).toBe(false);
    expect(onOpenChange).not.toHaveBeenCalled();
    escapeOn(content);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test.each([
    ['dari isiannya', () => field('line') as HTMLElement],
    ['sesudah fokus kembali ke teks', () => screen.getByLabelText('Isi')],
  ])('menutup isian nomor baris %s', async (_from, target) => {
    const { onOpenChange, content } = inDialog();
    ctrl(content, 'g', 71);
    escapeOn(target());
    await waitFor(() => expect(document.querySelector('.cm-goto-line')).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  test('menyatukan banyak kursor', () => {
    const { onOpenChange, content } = inDialog();
    const view = viewIn();
    act(() =>
      view.dispatch({
        selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(4)]),
      }),
    );
    escapeOn(content);
    expect(view.state.selection.ranges).toHaveLength(1);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe('Ctrl+S menjalankan Simpan tempat editor berada', () => {
  let current: ClFileDetailDto;
  const announced = () => vi.mocked(toast.info);

  beforeEach(() => {
    installIntersectionObserver();
    vi.spyOn(toast, 'info');
    current = {
      id: 'f1',
      path: 'a.rsc',
      role: 'script',
      kind: 'text',
      headRev: 3,
      size: 3,
      sha256: 'a'.repeat(64),
      updatedAt: '2026-11-28T01:00:00.000Z',
      updatedBy: 'x',
      removed: false,
      text: ':put 1',
    };
    apiMock.mockReset();
    apiMock.mockImplementation(async (id: string) => {
      if (id === 'clFiles.get') return current;
      if (id === 'clFiles.list' || id === 'clFolders.list') return [];
      if (id === 'clBundles.draft') return { issues: [] };
      // Penyimpanan sengaja tak pernah selesai: yang dihitung berapa kali dikirim.
      if (id === 'clFiles.save') return new Promise(() => undefined);
      throw new Error(`api tak terduga: ${id}`);
    });
  });

  afterEach(() => {
    vi.mocked(toast.info).mockRestore();
  });

  const saves = () => apiMock.mock.calls.filter((call) => call[0] === 'clFiles.save');
  const editorNamed = async (label: string) => {
    const content = await screen.findByLabelText(label);
    return { content, view: viewIn(content.closest('[data-slot="code-editor"]') as HTMLElement) };
  };

  test('halaman berkas: dua Ctrl+S selagi menyimpan = satu kiriman', async () => {
    await renderInRouter(<FileEditorPage fileId="f1" onBack={() => undefined} />);
    const { content, view } = await editorNamed('Isi a.rsc');
    await waitFor(() => expect(view.state.doc.toString()).toBe(':put 1'));
    ctrl(content, 's', 83);
    expect(announced()).toHaveBeenLastCalledWith('Belum ada perubahan');
    act(() => view.dispatch({ changes: { from: 0, insert: '# ' } }));
    announced().mockClear();
    ctrl(content, 's', 83);
    ctrl(content, 's', 83);
    await waitFor(() => expect(saves()).toHaveLength(1));
    ctrl(content, 's', 83);
    expect(saves()).toHaveLength(1);
    expect(announced()).not.toHaveBeenCalled();
  });

  test('settings.json: Ctrl+S menjelaskan bahwa hanya dibaca', async () => {
    current = { ...current, path: 'settings.json', role: 'settings', text: '{}' };
    await renderInRouter(<FileEditorPage fileId="f1" onBack={() => undefined} />);
    const { content } = await editorNamed('Isi settings.json');
    expect(ctrl(content, 's', 83)).toBe(true);
    expect(announced()).toHaveBeenLastCalledWith('settings.json hanya dibaca');
    expect(saves()).toHaveLength(0);
  });

  test('dialog skrip: Ctrl+S mengirim formnya sekali', async () => {
    await renderInRouter(
      <ScriptDraftDialog open onOpenChange={() => undefined} initialFolder="" suggestName />,
    );
    const { content } = await editorNamed('Isi skrip');
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('clFiles.list', null));
    ctrl(content, 's', 83);
    ctrl(content, 's', 83);
    await waitFor(() => expect(saves()).toHaveLength(1));
  });

  test('dialog skrip di daftar unggah: Ctrl+S memasukkan ke daftar', async () => {
    const onStage = vi.fn();
    await renderInRouter(
      <ScriptDraftDialog
        open
        onOpenChange={() => undefined}
        initialFolder=""
        suggestName
        staged={{ extraFolders: [], onStage }}
      />,
    );
    const { content } = await editorNamed('Isi skrip');
    // Dialog masih terpasang selama animasi menutup: tekanan kedua tidak boleh menambah baris kembar.
    ctrl(content, 's', 83);
    ctrl(content, 's', 83);
    expect(onStage).toHaveBeenCalledTimes(1);
    expect(onStage).toHaveBeenCalledWith({ folder: '', name: 'baru.rsc', text: '' });
  });
});
