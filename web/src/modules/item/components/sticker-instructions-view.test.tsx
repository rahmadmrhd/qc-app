import type {
  ItemStickerMarkView,
  ItemStickerPhotoDto,
  ResolvedStickerDto,
} from '@shared/contract';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

vi.mock('@/modules/files/queries', () => ({
  useFileUrl: (id: string) => ({
    url: `data:image/png;base64,${id}`,
    isLoading: false,
    isError: false,
  }),
}));

import { StickerInstructionsView } from './sticker-instructions-view';

const resolved = (patch: Partial<ResolvedStickerDto> = {}): ResolvedStickerDto => ({
  id: 's1',
  name: 'Stiker Postel',
  alias: '',
  fileId: 'f-s1',
  buCodes: [],
  inactive: false,
  ...patch,
});

const mark = (patch: Partial<ItemStickerMarkView> = {}): ItemStickerMarkView => ({
  x: 100,
  y: 200,
  target: { kind: 'sticker', stickerId: 's1' },
  note: '',
  targetName: 'Stiker Postel',
  resolved: [resolved()],
  unresolved: false,
  ...patch,
});

const photo = (patch: Partial<ItemStickerPhotoDto> = {}): ItemStickerPhotoDto => ({
  guideId: 'g1',
  guideName: 'Belakang',
  width: 800,
  height: 600,
  caption: 'Bagian belakang kardus',
  buId: null,
  rotation: 0,
  marks: [mark()],
  ...patch,
});

function renderView(
  photos: ItemStickerPhotoDto[],
  props: Partial<Parameters<typeof StickerInstructionsView>[0]> = {},
) {
  render(
    <StickerInstructionsView photos={photos} canEdit={false} editHref="/item/i1/edit" {...props} />,
  );
}

const asEl = (node: HTMLElement | undefined) => node as HTMLElement;

test('foto dengan tiga penanda: tiga baris daftar bernomor sama dengan penanda pada foto', () => {
  renderView([
    photo({
      marks: [
        mark({ note: 'Pojok kiri' }),
        mark({
          x: 500,
          y: 500,
          targetName: 'Manual Book',
          resolved: [resolved({ id: 's2', name: 'Manual Book', fileId: null })],
        }),
        mark({ x: 900, y: 900, note: 'Bawah' }),
      ],
    }),
  ]);
  expect(screen.getByText('Bagian belakang kardus')).toBeInTheDocument();
  const group = screen.getByRole('group', { name: 'Foto instruksi 1' });
  expect(group.querySelector('img')?.getAttribute('src')).toBe('/api/v1/files/g1');
  const markers = within(group).getAllByRole('button', { name: /^Penanda \d+$/ });
  expect(markers.map((button) => button.getAttribute('aria-label'))).toEqual([
    'Penanda 1',
    'Penanda 2',
    'Penanda 3',
  ]);
  const rows = within(screen.getByRole('list', { name: 'Penanda foto 1' })).getAllByRole(
    'listitem',
  );
  expect(rows).toHaveLength(3);
  expect(within(asEl(rows[0])).getByText('Stiker Postel')).toBeInTheDocument();
  expect(within(asEl(rows[0])).getByText('Pojok kiri')).toBeInTheDocument();
  expect(within(asEl(rows[0])).getByAltText('Contoh Stiker Postel')).toBeInTheDocument();
  expect(within(asEl(rows[1])).getByText('Manual Book')).toBeInTheDocument();
  expect(within(asEl(rows[1])).queryByRole('img')).not.toBeInTheDocument();
  expect(within(asEl(rows[2])).getByText('Bawah')).toBeInTheDocument();
  expect(rows.map((row) => row.getAttribute('data-mark'))).toEqual(['1', '2', '3']);
});

test('penanda jenis dengan dua hasil menampilkan dua stiker dalam satu baris bernomor', () => {
  renderView([
    photo({
      marks: [
        mark({
          target: { kind: 'type', typeId: 't1' },
          targetName: 'Postel',
          resolved: [
            resolved({ id: 's1', name: 'Postel A' }),
            resolved({ id: 's2', name: 'Postel B', alias: 'Pos B', fileId: 'f-s2' }),
          ],
        }),
      ],
    }),
  ]);
  const rows = within(screen.getByRole('list', { name: 'Penanda foto 1' })).getAllByRole(
    'listitem',
  );
  expect(rows).toHaveLength(1);
  expect(within(asEl(rows[0])).getByText('Postel A')).toBeInTheDocument();
  expect(within(asEl(rows[0])).getByText('Postel B')).toBeInTheDocument();
  expect(within(asEl(rows[0])).getByText('(Pos B)')).toBeInTheDocument();
  expect(within(asEl(rows[0])).getAllByRole('img')).toHaveLength(2);
});

test('belum ada stiker yang cocok menampilkan peringatan; stiker nonaktif diberi tanda', () => {
  renderView([
    photo({
      marks: [
        mark({
          target: { kind: 'type', typeId: 't1' },
          targetName: 'Segel',
          resolved: [],
          unresolved: true,
        }),
        mark({ resolved: [resolved({ name: 'Lama', inactive: true })] }),
      ],
    }),
  ]);
  expect(screen.getByText('Belum ada stiker Segel untuk BU ini')).toBeInTheDocument();
  expect(screen.getByText('nonaktif')).toBeInTheDocument();
});

test('kode BU stiker tampil hanya untuk item beberapa BU', () => {
  const photos = [photo({ marks: [mark({ resolved: [resolved({ buCodes: ['RTL', 'WHL'] })] })] })];
  const { unmount } = render(
    <StickerInstructionsView photos={photos} canEdit={false} editHref="/x" multiBu />,
  );
  expect(screen.getByText('RTL')).toBeInTheDocument();
  expect(screen.getByText('WHL')).toBeInTheDocument();
  unmount();
  renderView(photos);
  expect(screen.queryByText('RTL')).not.toBeInTheDocument();
});

test('lencana BU foto; label penanda di grid tersembunyi sampai diklik atau di-hover; daftar selalu tampil', async () => {
  renderView([photo({ buId: 'bu-a', marks: [mark()] })], { buLabels: { 'bu-a': 'RTL' } });
  expect(screen.getByText('RTL')).toBeInTheDocument();
  const marker = screen.getByRole('button', { name: 'Penanda 1' });
  const label = marker.parentElement?.querySelector('[data-mark-label]');
  expect(label?.textContent).toBe('Stiker Postel');
  expect(label?.className).toContain('hidden');

  // daftar di kartu grid selalu tampil
  const list = screen.getByRole('list', { name: 'Penanda foto 1' });
  expect(list.className).not.toContain('hidden');
  const row = within(list).getAllByRole('listitem')[0] as HTMLElement;

  // Hover pada baris daftar menyorot penanda dan menampilkan label di grid
  await userEvent.hover(row);
  expect(marker).toHaveAttribute('data-highlighted', 'true');
  expect(row).toHaveAttribute('data-highlighted', 'true');
  expect(label?.className).toContain('inline');
  expect(label?.className).not.toContain('hidden');

  await userEvent.unhover(row);
  expect(label?.className).toContain('hidden');

  // Klik pada baris daftar memilih dan menampilkan label di grid
  await userEvent.click(row);
  expect(marker).toHaveAttribute('aria-pressed', 'true');
  expect(label?.className).toContain('inline');
});

test('mengetuk penanda menyorot barisnya di daftar', async () => {
  renderView([photo({ marks: [mark(), mark({ x: 900, y: 900 })] })]);
  await userEvent.click(screen.getByRole('button', { name: 'Penanda 2' }));
  const rows = within(screen.getByRole('list', { name: 'Penanda foto 1' })).getAllByRole(
    'listitem',
  );
  expect(rows[1]).toHaveAttribute('data-selected', 'true');
  expect(rows[0]).not.toHaveAttribute('data-selected');
  expect(screen.getByRole('button', { name: 'Penanda 2' })).toHaveAttribute('aria-pressed', 'true');
});

test('tanpa foto: tanda Belum ada instruksi stiker, tanpa kanvas; tautan ke form hanya bila boleh ubah', () => {
  const { unmount } = render(
    <StickerInstructionsView photos={[]} canEdit={false} editHref="/item/i1/edit" />,
  );
  expect(screen.getByText('Belum ada instruksi stiker')).toBeInTheDocument();
  expect(screen.queryByRole('group')).not.toBeInTheDocument();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  unmount();
  render(<StickerInstructionsView photos={[]} canEdit editHref="/item/i1/edit" />);
  expect(screen.getByRole('link', { name: 'Tambahkan instruksi' })).toHaveAttribute(
    'href',
    '/item/i1/edit',
  );
});

test('foto tanpa penanda tetap tampil, tetapi tanda belum ada instruksi muncul', () => {
  renderView([photo({ marks: [] })]);
  expect(screen.getByRole('group', { name: 'Foto instruksi 1' })).toBeInTheDocument();
  expect(screen.getByText('Belum ada instruksi stiker')).toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Penanda foto 1' })).not.toBeInTheDocument();
});

test('onEdit mencegat klik tautan untuk navigasi SPA', async () => {
  const onEdit = vi.fn();
  render(<StickerInstructionsView photos={[]} canEdit editHref="/item/i1/edit" onEdit={onEdit} />);
  await userEvent.click(screen.getByRole('link', { name: 'Tambahkan instruksi' }));
  expect(onEdit).toHaveBeenCalledTimes(1);
});

test('dimensi foto 0: rasio diukur dari gambar saat dimuat', () => {
  renderView([photo({ width: 0, height: 0 })]);
  const group = screen.getByRole('group', { name: 'Foto instruksi 1' });
  const frame = group.querySelector('img')?.parentElement as HTMLElement;
  expect(frame.getAttribute('style')).toContain('4 / 3');
  const img = group.querySelector('img') as HTMLImageElement;
  Object.defineProperty(img, 'naturalWidth', { value: 900, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: 1200, configurable: true });
  fireEvent.load(img);
  expect(frame.getAttribute('style')).toContain('900 / 1200');
});

test('mengetuk penanda menggulir barisnya ke area terlihat; membatalkan pilihan tidak menggulir', async () => {
  const scroll = vi.fn();
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scroll;
  try {
    renderView([photo({ marks: [mark(), mark({ x: 900, y: 900 })] })]);
    await userEvent.click(screen.getByRole('button', { name: 'Penanda 2' }));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    const row = within(screen.getByRole('list', { name: 'Penanda foto 1' })).getAllByRole(
      'listitem',
    )[1];
    expect(scroll.mock.contexts[0]).toBe(row);
    await userEvent.click(screen.getByRole('button', { name: 'Penanda 2' }));
    expect(scroll).toHaveBeenCalledTimes(1);
  } finally {
    Element.prototype.scrollIntoView = original;
  }
});

test('foto disusun dalam grid katalog dan gambar portrait/landscape fit di dalam bingkai kotak', () => {
  renderView([
    photo({ guideId: 'g-land', width: 1200, height: 800, caption: 'Depan' }),
    photo({ guideId: 'g-port', width: 800, height: 1200, caption: 'Samping' }),
  ]);
  const firstGroup = screen.getByRole('group', { name: 'Foto instruksi 1' });
  const grid = firstGroup.parentElement as HTMLElement;
  expect(grid.className).toContain('grid');
  expect(grid.className).toContain('xl:grid-cols-5');

  const landFrame = firstGroup.querySelector('img')?.parentElement as HTMLElement;
  expect(landFrame.className).toContain('w-full');
  expect(landFrame.className).toContain('max-h-full');

  const secondGroup = screen.getByRole('group', { name: 'Foto instruksi 2' });
  const portFrame = secondGroup.querySelector('img')?.parentElement as HTMLElement;
  expect(portFrame.className).toContain('h-full');
  expect(portFrame.className).toContain('max-w-full');

  // Daftar penanda berada di dalam kartu grid masing-masing foto
  expect(within(firstGroup).getByRole('list', { name: 'Penanda foto 1' })).toBeInTheDocument();
  expect(within(secondGroup).getByRole('list', { name: 'Penanda foto 2' })).toBeInTheDocument();
});

test('klik foto membuka dialog pratinjau dengan kontrol zoom dan navigasi antar foto', async () => {
  renderView([
    photo({ guideId: 'g1', caption: 'Depan', marks: [mark({ note: 'Tempel di atas' })] }),
    photo({ guideId: 'g2', caption: 'Belakang', marks: [] }),
  ]);

  await userEvent.click(screen.getByRole('button', { name: 'Perbesar foto instruksi 1: Depan' }));

  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Foto 1: Depan')).toBeInTheDocument();
  expect(within(dialog).getByText('100%')).toBeInTheDocument();

  const viewport = within(dialog).getByTestId('instruction-photo-viewport');
  const zoomWrapper = viewport.firstElementChild as HTMLElement;
  expect(zoomWrapper.style.width).toBe('100%');

  // Perbesar zoom lewat tombol
  await userEvent.click(within(dialog).getByRole('button', { name: 'Perbesar zoom' }));
  expect(within(dialog).getByText('125%')).toBeInTheDocument();
  expect(zoomWrapper.style.width).toBe('125%');

  // Ctrl + roda mouse memperbesar/memperkecil zoom
  fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -100 });
  expect(within(dialog).getByText('150%')).toBeInTheDocument();
  expect(zoomWrapper.style.width).toBe('150%');

  // Pas lebar mengembalikan ke 100%
  await userEvent.click(within(dialog).getByRole('button', { name: 'Pas lebar' }));
  expect(within(dialog).getByText('100%')).toBeInTheDocument();

  // Double click memperbesar ke 200% dan double click lagi kembali ke 100%
  fireEvent.doubleClick(viewport, { clientX: 100, clientY: 100 });
  expect(within(dialog).getByText('200%')).toBeInTheDocument();
  fireEvent.doubleClick(viewport, { clientX: 100, clientY: 100 });
  expect(within(dialog).getByText('100%')).toBeInTheDocument();

  // Perkecil zoom
  await userEvent.click(within(dialog).getByRole('button', { name: 'Perkecil zoom' }));
  expect(within(dialog).getByText('75%')).toBeInTheDocument();

  // Klik penanda di dialog menyorot baris penanda pada panel samping/bawah dialog
  await userEvent.click(within(dialog).getByRole('button', { name: 'Penanda 1' }));
  const dialogMarks = within(dialog).getByRole('list', { name: 'Penanda dialog foto 1' });
  expect(within(dialogMarks).getByText('Tempel di atas')).toBeInTheDocument();
  expect(within(dialogMarks).getAllByRole('listitem')[0]).toHaveAttribute('data-selected', 'true');
  expect(within(dialog).getByTestId('instruction-dialog-layout').className).toContain('md:grid');

  // Pindah ke foto berikutnya mereset zoom ke 100%
  await userEvent.click(within(dialog).getByRole('button', { name: 'Foto berikutnya' }));
  expect(within(dialog).getByText('Foto 2: Belakang')).toBeInTheDocument();
  expect(within(dialog).getByText('100%')).toBeInTheDocument();
});

test('foto dengan rotasi 90 menukar rasio tampilan dan meneruskan rotasi ke grid dan dialog', async () => {
  renderView([photo({ guideId: 'g1', width: 800, height: 600, rotation: 90, caption: 'Tegak' })]);
  const group = screen.getByRole('group', { name: 'Foto instruksi 1' });
  const frame = group.querySelector('img')?.parentElement as HTMLElement;
  expect(frame).toHaveAttribute('data-rotation', '90');
  expect(frame.getAttribute('style')).toContain('600 / 800');

  await userEvent.click(screen.getByRole('button', { name: 'Perbesar foto instruksi 1: Tegak' }));
  const dialog = await screen.findByRole('dialog');
  const dialogFrame = dialog.querySelector('img')?.parentElement as HTMLElement;
  expect(dialogFrame).toHaveAttribute('data-rotation', '90');
  expect(dialogFrame.getAttribute('style')).toContain('600 / 800');
});

test('multi-BU label dan tooltip penanda tampil di grid serta dialog pratinjau', async () => {
  renderView([
    photo({
      guideId: 'g1',
      buId: 'bu-a',
      buIds: ['bu-a', 'bu-b'],
      buLabels: ['RTL - Retail', 'WHL - Wholesale'],
      caption: 'Keterangan lengkap foto',
      marks: [mark({ note: 'Tempel pojok kiri' })],
    }),
  ]);
  const group = screen.getByRole('group', { name: 'Foto instruksi 1' });
  expect(within(group).getByText('RTL - Retail')).toBeInTheDocument();
  expect(within(group).getByText('WHL - Wholesale')).toBeInTheDocument();
  expect(within(group).getByText('Keterangan lengkap foto')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: /Perbesar foto instruksi 1/ }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('RTL - Retail')).toBeInTheDocument();
  expect(within(dialog).getByText('WHL - Wholesale')).toBeInTheDocument();
  expect(within(dialog).getByText('Foto 1: Keterangan lengkap foto')).toBeInTheDocument();
  const aside = within(dialog).getByRole('complementary', { name: 'Detail foto instruksi 1' });
  expect(within(aside).queryByText('RTL - Retail')).not.toBeInTheDocument();
  expect(within(aside).queryByText('Keterangan lengkap foto')).not.toBeInTheDocument();

  // Di dialog: label penanda selalu tampil (baik desktop maupun ponsel), dan klik daftar penanda menyorot penanda di gambar
  const dialogMarker = within(dialog).getByRole('button', { name: 'Penanda 1' });
  const dialogLabel = dialogMarker.parentElement?.querySelector('[data-mark-label]');
  expect(dialogLabel?.textContent).toBe('Stiker Postel');
  expect(dialogLabel?.className).not.toContain('hidden');

  const dialogMarks = within(dialog).getByRole('list', { name: 'Penanda dialog foto 1' });
  await userEvent.click(within(dialogMarks).getAllByRole('listitem')[0] as HTMLElement);
  expect(dialogMarker).toHaveAttribute('aria-pressed', 'true');
  expect(dialogMarker.className).toContain('ring-4');
});

test('titik penanda terpusat independen dari label, label tepi kanan membalik ke kiri, tanpa containerType size', async () => {
  renderView([
    photo({
      guideId: 'g1',
      width: 800,
      height: 600,
      rotation: 90,
      marks: [mark({ x: 200, y: 300 }), mark({ x: 800, y: 400 })],
    }),
  ]);
  const group = screen.getByRole('group', { name: 'Foto instruksi 1' });
  const frame = group.querySelector('img')?.parentElement as HTMLElement;
  expect(frame.style.containerType).toBe('');

  const m1 = within(group).getByRole('button', { name: 'Penanda 1' });
  const m2 = within(group).getByRole('button', { name: 'Penanda 2' });
  const w1 = m1.parentElement as HTMLElement;
  const w2 = m2.parentElement as HTMLElement;
  expect(w1.className).toContain('size-0');
  expect(w1.className).not.toContain('-translate-x-1/2');
  expect(m1.className).toContain('-translate-x-1/2');
  expect(m1.className).toContain('-translate-y-1/2');

  const l1 = w1.querySelector('[data-mark-label]') as HTMLElement;
  const l2 = w2.querySelector('[data-mark-label]') as HTMLElement;
  expect(l1.className).toContain('absolute');
  expect(l1.className).toContain('left-3.5');
  expect(l2.className).toContain('right-3.5');
});

test('stiker tanpa foto tampil di daftarnya dan dihitung sebagai instruksi', () => {
  const { x: _x, y: _y, ...need } = mark({ note: 'di bawah unit' });
  renderView([], { needs: [need] });
  const list = screen.getByRole('list', { name: 'Stiker tanpa foto' });
  expect(within(list).getByText('Stiker Postel')).toBeInTheDocument();
  expect(within(list).getByText('di bawah unit')).toBeInTheDocument();
  expect(screen.queryByText('Belum ada instruksi stiker')).not.toBeInTheDocument();
});
