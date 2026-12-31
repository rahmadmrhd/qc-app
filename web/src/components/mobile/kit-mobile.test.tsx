import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ActionButton } from '@/components/action-button';
import { BulkBar, DataTable } from '@/components/data-table';
import { useBulkAction } from '@/components/data-table/use-bulk-action';
import { useRowSelection } from '@/components/data-table/use-row-selection';
import { GridView } from '@/components/grid/grid-view';
import { Fab } from '@/components/page/fab';
import { FormPage } from '@/components/page/form-page';
import { ActionDock, ListPage } from '@/components/page/list-page';
import { ListState } from '@/components/page/list-state';
import { SCROLL_TOP_THRESHOLD, ScrollToTop } from '@/components/page/scroll-to-top';
import { StickyActionBar } from '@/components/page/sticky-action-bar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { mockMatchMedia } from '@/test/match-media';
import { MobileCard } from './mobile-card';

const toast = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

/** Semua tes di sini berjalan di mode ponsel 360 px (lebar viewport 360, `matchMedia` sempit). */
let media: ReturnType<typeof mockMatchMedia>;
beforeEach(() => {
  window.innerWidth = 360;
  media = mockMatchMedia(false);
  localStorage.clear();
  toast.success.mockReset();
  toast.error.mockReset();
  toast.warning.mockReset();
});
afterEach(() => {
  media.restore();
  window.innerWidth = 1024;
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
});

test('MobileCard: judul, subjudul, badge, meta berlabel, aksi kanan, leading; tone dan terpilih', () => {
  render(
    <ul>
      <MobileCard
        title="Asus RT-AX55"
        subtitle="Router"
        badges={[<span key="a">Aktif</span>, null, false]}
        meta={[{ id: 'bu', label: 'BU', value: 'NET' }]}
        leading={<input type="checkbox" aria-label="Pilih" />}
        actions={<button type="button">Aksi</button>}
        footer={<p>catatan</p>}
        selected
        tone="warn"
      />
    </ul>,
  );
  const card = screen.getByRole('listitem');
  expect(within(card).getByText('Asus RT-AX55')).toBeInTheDocument();
  expect(within(card).getByText('Router')).toBeInTheDocument();
  expect(within(card).getByText('Aktif')).toBeInTheDocument();
  expect(within(card).getByText('BU')).toBeInTheDocument();
  expect(within(card).getByText('NET')).toBeInTheDocument();
  expect(within(card).getByRole('button', { name: 'Aksi' })).toBeInTheDocument();
  expect(within(card).getByText('catatan')).toBeInTheDocument();
  expect(card).toHaveAttribute('data-state', 'selected');
  expect(card.className).toContain('border-warning-text/35');
  // 360 px: teks panjang membungkus, tidak melebarkan kartu.
  expect(card.querySelector('.break-words')).not.toBeNull();
});

test('ListState: galat awal, kosong karena filter, kosong biasa dengan ajakan aksi, dan daftar', async () => {
  const onRetry = vi.fn();
  const onClear = vi.fn();
  const { rerender } = render(
    <ListState isError onRetry={onRetry} isEmpty>
      <p>daftar</p>
    </ListState>,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('Gagal memuat data');
  await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
  expect(onRetry).toHaveBeenCalled();

  rerender(
    <ListState isEmpty filtered onClearFilters={onClear}>
      <p>daftar</p>
    </ListState>,
  );
  expect(screen.getByText('Tidak ada hasil untuk filter ini.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Hapus filter' }));
  expect(onClear).toHaveBeenCalled();

  rerender(
    <ListState
      isEmpty
      empty="Belum ada merk."
      emptyAction={<button type="button">Tambah merk</button>}
    >
      <p>daftar</p>
    </ListState>,
  );
  expect(screen.getByText('Belum ada merk.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tambah merk' })).toBeInTheDocument();

  rerender(
    <ListState isEmpty={false}>
      <p>daftar</p>
    </ListState>,
  );
  expect(screen.getByText('daftar')).toBeInTheDocument();
});

test('DataTable dan GridView memakai ListState: kosong karena filter dengan tombol hapus filter', async () => {
  const onClear = vi.fn();
  render(
    <DataTable
      rows={[]}
      rowKey={(row: { id: string }) => row.id}
      columns={[{ id: 'a', header: 'A', cell: () => null }]}
      label="Daftar"
      filtered
      onClearFilters={onClear}
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Hapus filter' }));
  expect(onClear).toHaveBeenCalledTimes(1);
});

test('GridView: kosong karena filter dan kosong dengan ajakan aksi; tanpa teks kosong tak menampilkan apa pun', () => {
  const props = {
    items: [] as string[],
    itemKey: (item: string) => item,
    renderItem: (item: string) => <div>{item}</div>,
    label: 'Gambar',
  };
  const { rerender, container } = render(<GridView {...props} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<GridView {...props} filtered onClearFilters={() => undefined} />);
  expect(screen.getByRole('button', { name: 'Hapus filter' })).toBeInTheDocument();
  rerender(
    <GridView
      {...props}
      empty="Belum ada gambar"
      emptyAction={<button type="button">Unggah</button>}
    />,
  );
  expect(screen.getByRole('button', { name: 'Unggah' })).toBeInTheDocument();
});

test('Fab: tombol ikon bulat yang meneruskan props', async () => {
  const onClick = vi.fn();
  render(<Fab aria-label="Tambah merk" onClick={onClick} />);
  const fab = screen.getByRole('button', { name: 'Tambah merk' });
  expect(fab.className).toContain('size-14');
  await userEvent.click(fab);
  expect(onClick).toHaveBeenCalled();
});

function scrollElement(element: Element, top: number) {
  Object.defineProperty(element, 'scrollTop', { value: top, configurable: true });
  act(() => {
    element.dispatchEvent(new Event('scroll'));
  });
}

test('ScrollToTop: muncul setelah gulir jauh dan menggulir ke atas', async () => {
  const scrollTo = vi.fn();
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
  render(<ScrollToTop />);
  expect(screen.queryByRole('button', { name: 'Ke atas' })).toBeNull();
  Object.defineProperty(window, 'scrollY', {
    value: SCROLL_TOP_THRESHOLD + 100,
    configurable: true,
  });
  act(() => {
    window.dispatchEvent(new Event('scroll'));
  });
  await userEvent.click(screen.getByRole('button', { name: 'Ke atas' }));
  expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
});

test('ScrollToTop: naik di atas aksi mengambang, juga saat aksinya berupa laci', () => {
  render(
    <>
      <ActionDock items={[<span key="a">A</span>, <span key="b">B</span>]} />
      <div data-slot="table-scroller" data-testid="table" />
      <ScrollToTop />
    </>,
  );
  scrollElement(screen.getByTestId('table'), SCROLL_TOP_THRESHOLD + 1);
  const slot = screen
    .getByRole('button', { name: 'Ke atas' })
    .className.match(/\[html:has\((\[data-slot=[\w-]+\])\)_&\]:bottom-\[calc\(5\.5rem/)?.[1];
  // Pemicu laci menimpa `data-slot` tombolnya, jadi patokannya harus wadahnya.
  expect(document.querySelector(slot ?? 'tidak-ada')).not.toBeNull();
});

test('ScrollToTop: mengikuti pembungkus tabel, mengabaikan penggulir di dalam dialog', async () => {
  render(
    <>
      <div data-slot="table-scroller" data-testid="table" />
      <div role="dialog">
        <div data-slot="table-scroller" data-testid="dialog-table" />
      </div>
      <ScrollToTop />
    </>,
  );
  scrollElement(screen.getByTestId('dialog-table'), SCROLL_TOP_THRESHOLD + 1);
  expect(screen.queryByRole('button', { name: 'Ke atas' })).toBeNull();
  const table = screen.getByTestId('table');
  const scrollTo = vi.fn();
  table.scrollTo = scrollTo as unknown as typeof table.scrollTo;
  scrollElement(table, SCROLL_TOP_THRESHOLD + 1);
  await userEvent.click(screen.getByRole('button', { name: 'Ke atas' }));
  expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  scrollElement(table, 0);
  expect(screen.queryByRole('button', { name: 'Ke atas' })).toBeNull();
});

test('ListPage ponsel: hitungan hasil di samping judul dan satu aksi = tombol mengambang', () => {
  mockMatchMedia(false);
  render(
    <TooltipProvider>
      <ListPage
        title="Merk"
        count="12 merk"
        createAction={{ label: 'Tambah merk', onClick: () => undefined }}
      >
        <p>isi</p>
      </ListPage>
    </TooltipProvider>,
  );
  expect(screen.getByRole('status')).toHaveTextContent('12 merk');
  expect(screen.getByRole('button', { name: 'Tambah merk' }).closest('.fixed')).not.toBeNull();
  Reflect.deleteProperty(window, 'matchMedia');
});

test('ListPage ponsel: aksi header pindah ke laci, aksi utama paling bawah', async () => {
  mockMatchMedia(false);
  render(
    <TooltipProvider>
      <ListPage
        title="Merk"
        actions={<button type="button">Impor</button>}
        createAction={{ label: 'Tambah merk', onClick: () => undefined, tour: 'merk-baru' }}
      >
        <p>isi</p>
      </ListPage>
    </TooltipProvider>,
  );
  expect(screen.queryByRole('button', { name: 'Impor' })).toBeNull();
  // Laci tertutup: target panduan tetap ada, di pemicu.
  expect(document.querySelector('[data-tour="merk-baru"]')).toBe(
    screen.getByRole('button', { name: 'Aksi lainnya' }),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Aksi lainnya' }));
  const names = within(await screen.findByRole('dialog'))
    .getAllByRole('button')
    .map((button) => button.textContent);
  expect(names).toEqual(['Impor', 'Tambah merk']);
  Reflect.deleteProperty(window, 'matchMedia');
});

test('idempoten: ActionButton dengan onClick async hanya memicu satu kiriman walau diketuk dua kali', async () => {
  let resolve: () => void = () => undefined;
  const send = vi.fn(
    () =>
      new Promise<void>((done) => {
        resolve = done;
      }),
  );
  render(
    <TooltipProvider>
      <ActionButton action="save" onClick={send} />
    </TooltipProvider>,
  );
  const button = screen.getByRole('button', { name: 'Simpan' });
  // Dua klik pada tick yang sama (sebelum render ulang menonaktifkan tombol).
  fireEvent.click(button);
  fireEvent.click(button);
  expect(send).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: /Menyimpan/ })).toBeDisabled();
  await act(async () => {
    resolve();
  });
  expect(screen.getByRole('button', { name: 'Simpan' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
  expect(send).toHaveBeenCalledTimes(2);
});

test('idempoten: busy dari pemanggil mematikan tombol', async () => {
  const send = vi.fn();
  render(
    <TooltipProvider>
      <ActionButton action="delete" busy onClick={send} />
    </TooltipProvider>,
  );
  await userEvent.click(screen.getByRole('button'));
  expect(send).not.toHaveBeenCalled();
});

test('idempoten: FormPage submitting mematikan Simpan dan Batal (bar bawah ponsel)', () => {
  render(
    <TooltipProvider>
      <FormPage formId="f" title="Tambah" onCancel={() => undefined} submitting>
        <form id="f" />
      </FormPage>
    </TooltipProvider>,
  );
  const bar = screen.getByRole('region', { name: 'Aksi form' });
  expect(within(bar).getByRole('button', { name: 'Batal' })).toBeDisabled();
  expect(within(bar).getByRole('button', { name: /Menyimpan/ })).toBeDisabled();
});

test('idempoten: useBulkAction hanya satu proses per waktu', async () => {
  let resolve: (value: string[]) => void = () => undefined;
  const send = vi.fn(
    () =>
      new Promise<string[]>((done) => {
        resolve = done;
      }),
  );
  const { result } = renderHook(() => {
    const selection = useRowSelection('x');
    return { selection, bulk: useBulkAction({ selection, send, verb: 'dihapus' }) };
  });
  act(() => result.current.selection.toggle('1'));
  await act(async () => {
    void result.current.bulk.run();
    void result.current.bulk.run();
  });
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => {
    resolve(['1']);
  });
});

test('toast hasil aksi massal memuat Urungkan bila ada jalan kembali dan menjalankannya satu kali', async () => {
  const undo = vi.fn(async (ids: string[]) => ids);
  const { result } = renderHook(() => {
    const selection = useRowSelection('x');
    return {
      selection,
      bulk: useBulkAction({
        selection,
        send: async (ids) => ids,
        verb: 'dinonaktifkan',
        subject: 'merk',
        undo: { run: undo },
      }),
    };
  });
  act(() => result.current.selection.toggle('1'));
  await act(async () => {
    await result.current.bulk.run();
  });
  expect(toast.success).toHaveBeenCalledTimes(1);
  const [message, options] = toast.success.mock.calls[0] as [
    string,
    { action: { label: string; onClick: () => void } },
  ];
  expect(message).toBe('1 merk dinonaktifkan');
  expect(options.action.label).toBe('Urungkan');
  options.action.onClick();
  options.action.onClick();
  expect(undo).toHaveBeenCalledTimes(1);
  expect(undo).toHaveBeenCalledWith(['1']);
});

function renderUndo(options: {
  send?: (ids: string[]) => Promise<string[]>;
  changed?: (ids: string[]) => string[];
  run: (ids: string[]) => Promise<readonly unknown[]>;
  reload?: () => void;
}) {
  return renderHook(() => {
    const selection = useRowSelection('x');
    return {
      selection,
      bulk: useBulkAction({
        selection,
        send: options.send ?? (async (ids) => ids),
        verb: 'diaktifkan',
        reload: options.reload,
        undo: { changed: options.changed, run: options.run },
      }),
    };
  });
}

function undoOptions() {
  return toast.success.mock.calls[0]?.[1] as { action: { onClick: () => void } };
}

test('Urungkan hanya membalik id yang benar-benar berubah (changed) dan memuat ulang sesudahnya', async () => {
  const run = vi.fn(async (ids: string[]) => ids);
  const reload = vi.fn();
  const { result } = renderUndo({ changed: (ids) => ids.filter((id) => id !== '2'), run, reload });
  act(() => {
    result.current.selection.toggle('1');
    result.current.selection.toggle('2');
  });
  await act(async () => {
    await result.current.bulk.run();
  });
  await act(async () => {
    undoOptions().action.onClick();
  });
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith(['1']);
  expect(reload).toHaveBeenCalled();
});

test('Urungkan dipecah per 100 id', async () => {
  const ids = Array.from({ length: 150 }, (_, index) => `i${index}`);
  const run = vi.fn(async (chunk: string[]) => chunk);
  const { result } = renderUndo({ run });
  act(() => {
    for (const id of ids) result.current.selection.toggle(id);
  });
  await act(async () => {
    await result.current.bulk.run();
  });
  await act(async () => {
    undoOptions().action.onClick();
  });
  expect(run).toHaveBeenCalledTimes(2);
  expect(run.mock.calls[0]?.[0]).toHaveLength(100);
  expect(run.mock.calls[1]?.[0]).toHaveLength(50);
});

test('Urungkan yang gagal tidak terkunci: dapat ditekan lagi untuk id yang tersisa', async () => {
  const run = vi
    .fn<(ids: string[]) => Promise<readonly unknown[]>>()
    .mockRejectedValueOnce(new Error('gagal'))
    .mockImplementation(async (ids) => ids);
  const { result } = renderUndo({ run });
  act(() => result.current.selection.toggle('1'));
  await act(async () => {
    await result.current.bulk.run();
  });
  await act(async () => {
    undoOptions().action.onClick();
  });
  expect(toast.error).toHaveBeenCalled();
  await act(async () => {
    undoOptions().action.onClick();
  });
  expect(run).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenLastCalledWith(['1']);
});

test('StickyActionBar naik setinggi papan ketik layar (--kb) agar tak tertutup di iOS (review I8)', () => {
  render(<StickyActionBar label="Aksi">isi</StickyActionBar>);
  expect(screen.getByRole('region', { name: 'Aksi' }).className).toContain(
    'bottom-[calc(var(--kb,0px)+var(--status-bar-h,0px))]',
  );
});

test('StickyActionBar fixed selebar layar dan mengukur tingginya ke --action-bar-h (P2)', () => {
  const { unmount } = render(<StickyActionBar label="Aksi">isi</StickyActionBar>);
  const bar = screen.getByRole('region', { name: 'Aksi' });
  expect(bar.className).toContain('fixed');
  expect(bar.className).toContain('inset-x-0');
  expect(document.documentElement.style.getPropertyValue('--action-bar-h')).toBe('0px');
  unmount();
  expect(document.documentElement.style.getPropertyValue('--action-bar-h')).toBe('0px');
});

test('ActionButton emphasis="primary": Ubah (outline) jadi solid; aksi non-primary tetap berwarnanya', () => {
  render(
    <TooltipProvider>
      <ActionButton action="edit" emphasis="primary" />
      <ActionButton action="delete" emphasis="primary" />
    </TooltipProvider>,
  );
  expect(screen.getByRole('button', { name: 'Ubah' }).className).toContain('bg-primary');
  expect(screen.getByRole('button', { name: 'Hapus' }).className).not.toContain('bg-primary');
});

test('ActionButton: janji yang ditolak membuka kunci tombol lagi dan thenable ikut dihitung (review M3)', async () => {
  let reject: (reason: Error) => void = () => undefined;
  const onClick = vi.fn(
    () =>
      ({
        // biome-ignore lint/suspicious/noThenProperty: sengaja thenable untuk menguji `ActionButton` yang menunggu hasil
        then: (_ok: () => void, fail: (reason: Error) => void) => {
          reject = fail;
        },
      }) as PromiseLike<void>,
  );
  render(<ActionButton action="save" onClick={onClick} />);
  await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
  expect(screen.getByRole('button')).toBeDisabled();
  await act(async () => {
    reject(new Error('gagal'));
  });
  expect(screen.getByRole('button')).toBeEnabled();
});

test('BulkBar ponsel: aksi di "Aksi lainnya" ikut nonaktif selama aksi massal berjalan (review M1)', async () => {
  const bar = (busy: boolean) => (
    <BulkBar count={2} onClear={() => undefined} busy={busy}>
      <ActionButton action="activate" />
      <ActionButton action="deactivate" />
      <ActionButton action="delete" />
    </BulkBar>
  );
  const { rerender } = render(bar(false));
  await userEvent.click(screen.getByRole('button', { name: 'Aksi lainnya' }));
  expect(await screen.findByRole('button', { name: 'Hapus' })).toBeEnabled();
  rerender(bar(true));
  expect(screen.getByRole('button', { name: 'Hapus' })).toBeDisabled();
});
