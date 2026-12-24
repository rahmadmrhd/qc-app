import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { mockMatchMedia } from '@/test/match-media';
import { clickMoreAction, hasNoMoreActions, moreActionNames } from '@/test/more-actions';
import { PageContainer } from './page-container';
import { DetailList, leadActionId, ViewMeta, ViewPage, ViewSection } from './view-page';

afterEach(() => {
  Reflect.deleteProperty(window, 'matchMedia');
  window.innerWidth = 1024;
});

async function renderInRouter(element: ReactNode) {
  const root = createRootRoute({ component: () => <>{element}</> });
  const target = createRoute({ getParentRoute: () => root, path: '/item', component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([target]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  await act(async () => {
    render(<RouterProvider router={router} />);
  });
}

test('judul h1, badge, aksi, banner, dan aside dirender', () => {
  render(
    <ViewPage
      title="Asus RT-AX55"
      badge={<span>Aktif</span>}
      actions={<button type="button">Ubah</button>}
      banner={<div>Data ini sudah dihapus</div>}
      aside={<p>samping</p>}
    >
      <p>isi</p>
    </ViewPage>,
  );
  expect(screen.getByRole('heading', { level: 1, name: 'Asus RT-AX55' })).toBeInTheDocument();
  expect(screen.getByText('Aktif')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ubah' })).toBeInTheDocument();
  expect(screen.getByText('Data ini sudah dihapus')).toBeInTheDocument();
  expect(screen.getByText('samping')).toBeInTheDocument();
  expect(screen.getByText('isi')).toBeInTheDocument();
});

test('tab berpindah isi saat diklik dan melaporkan lewat onTabChange', async () => {
  const onTabChange = vi.fn();
  render(
    <ViewPage
      title="Merk"
      tabs={[
        { id: 'detail', label: 'Detail', content: <p>isi detail</p> },
        { id: 'riwayat', label: 'Riwayat', content: <p>isi riwayat</p> },
      ]}
      onTabChange={onTabChange}
    />,
  );
  expect(screen.getByText('isi detail')).toBeVisible();
  expect(screen.queryByText('isi riwayat')).toBeNull();
  await userEvent.click(screen.getByRole('tab', { name: 'Riwayat' }));
  expect(screen.getByText('isi riwayat')).toBeVisible();
  expect(onTabChange).toHaveBeenCalledWith('riwayat');
  expect(screen.getByRole('tablist').className).toContain('sticky');
});

test('tab terkendali mengikuti prop tab', () => {
  render(
    <ViewPage
      title="Merk"
      tab="riwayat"
      tabs={[
        { id: 'detail', label: 'Detail', content: <p>isi detail</p> },
        { id: 'riwayat', label: 'Riwayat', content: <p>isi riwayat</p> },
      ]}
    />,
  );
  expect(screen.getByText('isi riwayat')).toBeVisible();
});

test('DetailList: nilai kosong "—", butir hidden dilewati', () => {
  render(
    <DetailList
      items={[
        { label: 'Merk', value: 'Asus' },
        { label: 'Catatan', value: '' },
        { label: 'Kosong', value: null },
        { label: 'Rahasia', value: 'x', hidden: true },
      ]}
    />,
  );
  expect(screen.getByText('Asus')).toBeInTheDocument();
  expect(screen.getAllByText('—')).toHaveLength(2);
  expect(screen.queryByText('Rahasia')).toBeNull();
});

test('ViewSection merender judul dan isi', () => {
  render(
    <ViewSection title="Informasi">
      <p>isi</p>
    </ViewSection>,
  );
  expect(screen.getByRole('heading', { level: 2, name: 'Informasi' })).toBeInTheDocument();
});

test('ViewMeta tanpa createdBy tidak menampilkan "Dibuat"; "Diubah oleh" bila ada', () => {
  render(<ViewMeta updatedBy="budi@qc.local" updatedAt="2026-11-12T03:00:00.000Z" />);
  expect(screen.queryByText(/Dibuat/)).toBeNull();
  expect(screen.getByText(/oleh budi@qc.local/)).toBeInTheDocument();
});

test('ViewMeta menampilkan Dibuat bila DTO punya createdBy dan tautan tanpa angka', async () => {
  await renderInRouter(
    <ViewMeta
      createdBy="ani@qc.local"
      createdAt="2026-11-01T03:00:00.000Z"
      links={[{ label: 'Lihat Serial Number item ini', to: '/item' as never }]}
    />,
  );
  expect(screen.getByText(/oleh ani@qc.local/)).toBeInTheDocument();
  const link = await screen.findByRole('link', { name: 'Lihat Serial Number item ini' });
  expect(link).toHaveAttribute('href', '/item');
  expect(within(link.closest('ul') as HTMLElement).queryByText(/\d/)).toBeNull();
});

test('tab terkendali dengan id tak dikenal jatuh ke tab pertama', () => {
  render(
    <ViewPage
      title="Merk"
      tab="hilang"
      tabs={[
        { id: 'detail', label: 'Detail', content: <p>isi detail</p> },
        { id: 'riwayat', label: 'Riwayat', content: <p>isi riwayat</p> },
      ]}
    />,
  );
  expect(screen.getByText('isi detail')).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Detail' })).toHaveAttribute('aria-selected', 'true');
});

const ITEMS = (onEdit: () => void, onDelete: () => void) => [
  { id: 'edit', action: 'edit' as const, label: 'Ubah', onSelect: onEdit },
  { id: 'delete', action: 'delete' as const, onSelect: onDelete },
];

test('actionItems di desktop: aksi utama jadi tombol di bar judul, sisanya di menu "Aksi lainnya", tanpa bar bawah', async () => {
  mockMatchMedia(true);
  const onDelete = vi.fn();
  render(<ViewPage title="X" actionItems={ITEMS(vi.fn(), onDelete)} />);
  expect(screen.getByRole('button', { name: 'Ubah' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Hapus' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Aksi halaman' })).toBeNull();
  await clickMoreAction('Hapus');
  expect(onDelete).toHaveBeenCalledTimes(1);
});

test('aksi utama dibatasi tiga: yang bertanda primary lebih dari tiga sisanya masuk menu (desktop)', async () => {
  mockMatchMedia(true);
  const entry = (id: string, label: string) => ({
    id,
    action: 'edit' as const,
    label,
    primary: true,
    onSelect: vi.fn(),
  });
  render(
    <ViewPage
      title="X"
      actionItems={[entry('a', 'Satu'), entry('b', 'Dua'), entry('c', 'Tiga'), entry('d', 'Empat')]}
    />,
  );
  for (const name of ['Satu', 'Dua', 'Tiga']) {
    expect(screen.getByRole('button', { name })).toBeInTheDocument();
  }
  expect(screen.queryByRole('button', { name: 'Empat' })).toBeNull();
  expect(await moreActionNames()).toEqual(['Empat']);
});

test('tanpa sisa aksi tidak ada tombol "Aksi lainnya"', () => {
  mockMatchMedia(true);
  render(
    <ViewPage
      title="X"
      actionItems={[
        { id: 'edit', action: 'edit', label: 'Ubah', primary: true, onSelect: vi.fn() },
      ]}
    />,
  );
  expect(hasNoMoreActions()).toBe(true);
});

test('actionItems di ponsel: aksi utama di bar bawah, sisanya di menu "Aksi lainnya"', async () => {
  window.innerWidth = 360;
  mockMatchMedia(false);
  const onEdit = vi.fn();
  const onDelete = vi.fn();
  render(<ViewPage title="X" actionItems={ITEMS(onEdit, onDelete)} />);
  const bar = screen.getByRole('region', { name: 'Aksi halaman' });
  await userEvent.click(within(bar).getByRole('button', { name: 'Ubah' }));
  expect(onEdit).toHaveBeenCalledTimes(1);
  expect(bar.className).toContain('fixed');
  // Aksi utama (Ubah) berwarna primary solid, bukan outline.
  expect(within(bar).getByRole('button', { name: 'Ubah' }).className).toContain('bg-primary');
  expect(screen.getByRole('heading', { level: 1 }).closest('.sr-only')).not.toBeNull();
  expect(within(bar).queryByRole('button', { name: 'Hapus' })).toBeNull();
  await userEvent.click(within(bar).getByRole('button', { name: 'Aksi lainnya' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Hapus' }));
  expect(onDelete).toHaveBeenCalledTimes(1);
});

test('ponsel: aksi utama yang nonaktif beralasan tetap mengisi bar bawah (flex-1) dan alasannya terlihat', () => {
  mockMatchMedia(false);
  render(
    <ViewPage
      title="X"
      actionItems={[
        {
          id: 'status',
          action: 'deactivate' as const,
          disabled: true,
          disabledReason: 'Tidak dapat menonaktifkan akun Anda sendiri',
          onSelect: vi.fn(),
        },
      ]}
    />,
  );
  const bar = screen.getByRole('region', { name: 'Aksi halaman' });
  const button = within(bar).getByRole('button', { name: 'Nonaktifkan' });
  expect(button).toBeDisabled();
  expect(button.parentElement).toHaveClass('flex-1');
  expect(within(bar).getByText('Tidak dapat menonaktifkan akun Anda sendiri')).toBeVisible();
});

const UNDUH = (onPdf: () => void, onPng: () => void) => ({
  id: 'download',
  action: 'download' as const,
  label: 'Unduh',
  onSelect: () => undefined,
  submenu: [
    {
      id: 'pdf',
      action: 'download' as const,
      label: 'Unduh PDF',
      shortLabel: 'PDF',
      onSelect: onPdf,
    },
    {
      id: 'png',
      action: 'download' as const,
      label: 'Unduh PNG',
      shortLabel: 'PNG',
      onSelect: onPng,
    },
  ],
});

test('desktop: aksi bersubmenu = satu tombol dengan satu dropdown berisi butirnya', async () => {
  mockMatchMedia(true);
  const onPdf = vi.fn();
  const onPng = vi.fn();
  render(
    <ViewPage
      title="X"
      actionItems={[ITEMS(vi.fn(), vi.fn())[0] as never, { ...UNDUH(onPdf, onPng), primary: true }]}
    />,
  );
  expect(screen.queryByRole('button', { name: 'Unduh PDF' })).toBeNull();
  // Entri bersubmenu bertanda `primary` tampil sebagai satu tombol dengan satu dropdown (hanya desktop).
  await userEvent.click(screen.getByRole('button', { name: 'Unduh' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Unduh PDF' }));
  expect(onPdf).toHaveBeenCalledTimes(1);
  expect(onPng).not.toHaveBeenCalled();
});

test('ponsel: aksi bersubmenu menjadi grup datar di menu "Aksi lainnya" (tanpa menu bersarang)', async () => {
  mockMatchMedia(false);
  const onPdf = vi.fn();
  render(
    <ViewPage
      title="X"
      actionItems={[ITEMS(vi.fn(), vi.fn())[0] as never, UNDUH(onPdf, vi.fn())]}
    />,
  );
  const bar = screen.getByRole('region', { name: 'Aksi halaman' });
  // Aksi bersubmenu tak pernah menjadi tombol utama di bar.
  expect(within(bar).queryByRole('button', { name: 'Unduh' })).toBeNull();
  await userEvent.click(within(bar).getByRole('button', { name: 'Aksi lainnya' }));
  expect(await screen.findAllByRole('menu')).toHaveLength(1);
  expect(screen.getByText('Unduh')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('menuitem', { name: 'PDF' }));
  expect(onPdf).toHaveBeenCalledTimes(1);
});

test('ponsel: beberapa aksi `primary` mengisi bar bawah bersama (Lapor rusak + Ubah), sisanya di menu', () => {
  mockMatchMedia(false);
  render(
    <ViewPage
      title="X"
      actionItems={[
        { id: 'report', action: 'reportDamage', primary: true, onSelect: vi.fn() },
        { id: 'edit', action: 'edit', primary: true, onSelect: vi.fn() },
        { id: 'delete', action: 'delete', onSelect: vi.fn() },
      ]}
    />,
  );
  const bar = screen.getByRole('region', { name: 'Aksi halaman' });
  const labels = within(bar)
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent);
  expect(labels).toEqual(['Lapor rusak', 'Ubah', 'Aksi lainnya']);
});

test('ponsel: dua aksi bersubmenu berurutan dipisah satu garis dan induk nonaktif menonaktifkan butirnya', async () => {
  mockMatchMedia(false);
  render(
    <ViewPage
      title="X"
      actionItems={[
        {
          ...UNDUH(vi.fn(), vi.fn()),
          id: 'dl1',
          label: 'Unduh A',
          disabled: true,
          disabledReason: 'Belum siap',
        },
        { ...UNDUH(vi.fn(), vi.fn()), id: 'dl2', label: 'Unduh B' },
        { id: 'delete', action: 'delete', onSelect: vi.fn() },
      ]}
    />,
  );
  const bar = screen.getByRole('region', { name: 'Aksi halaman' });
  await userEvent.click(within(bar).getByRole('button', { name: 'Aksi lainnya' }));
  const menu = await screen.findByRole('menu');
  const separators = within(menu).getAllByRole('separator');
  expect(separators).toHaveLength(1); // grup A | grup B (Hapus jadi tombol utama di bar)
  for (const separator of separators) {
    expect(separator.nextElementSibling?.getAttribute('role')).not.toBe('separator');
  }
  const [pdfA] = within(menu).getAllByRole('menuitem', { name: /PDF/ });
  expect(pdfA).toHaveAttribute('aria-disabled', 'true');
  expect(within(menu).getAllByText('Belum siap').length).toBeGreaterThan(0);
});

test('satu gerbang ponsel: h1 sr-only pada viewport < 768 walau lebar <main> cukup (704-767 px); tampil di >= 768 px', () => {
  mockMatchMedia(true);
  window.innerWidth = 740;
  const { unmount } = render(<ViewPage title="X" />);
  expect(screen.getByRole('heading', { level: 1 }).closest('.sr-only')).not.toBeNull();
  unmount();
  window.innerWidth = 1024;
  render(<ViewPage title="X" />);
  expect(screen.getByRole('heading', { level: 1 }).closest('.sr-only')).toBeNull();
});

test('ponsel tanpa lencana dan tanpa aksi di bar atas: tanpa bar headroom kosong; judul tetap untuk pembaca layar', () => {
  window.innerWidth = 360;
  mockMatchMedia(false);
  const { container } = render(<ViewPage title="Merk A">isi</ViewPage>);
  expect(container.querySelector('[data-headroom-frame] .sticky')).toBeNull();
  expect(
    screen.getByRole('heading', { level: 1, name: 'Merk A' }).closest('.sr-only'),
  ).not.toBeNull();
});

test('ponsel dengan lencana atau `actions`: bar atas tetap tampil; 704-767 px dengan aksi terstruktur memakai bar atas', () => {
  window.innerWidth = 360;
  const media = mockMatchMedia(false);
  const { container, unmount } = render(
    <ViewPage title="X" badge={<span>Nonaktif</span>}>
      isi
    </ViewPage>,
  );
  expect(container.querySelector('[data-headroom-frame] .sticky')).not.toBeNull();
  unmount();
  window.innerWidth = 744;
  media.set(true);
  render(<ViewPage title="X" actionItems={ITEMS(vi.fn(), vi.fn())} />);
  expect(screen.getByRole('button', { name: 'Ubah' })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Aksi halaman' })).toBeNull();
  media.restore();
});

test('actionsTour: data-tour pada pembungkus aksi bar judul (desktop)', () => {
  mockMatchMedia(true);
  render(<ViewPage title="X" actionsTour="serial-actions" actionItems={ITEMS(vi.fn(), vi.fn())} />);
  const wrapper = document.querySelector('[data-tour="serial-actions"]') as HTMLElement;
  expect(wrapper).not.toBeNull();
  expect(within(wrapper).getByRole('button', { name: 'Ubah' })).toBeInTheDocument();
  expect(within(wrapper).getByRole('button', { name: 'Aksi lainnya' })).toBeInTheDocument();
});

test('actionsTour: data-tour juga ada di bar bawah ponsel dan membungkus tombol utama dan menu', () => {
  window.innerWidth = 360;
  mockMatchMedia(false);
  render(<ViewPage title="X" actionsTour="serial-actions" actionItems={ITEMS(vi.fn(), vi.fn())} />);
  const bar = screen.getByRole('region', { name: 'Aksi halaman' });
  const wrapper = bar.querySelector('[data-tour="serial-actions"]') as HTMLElement;
  expect(wrapper).not.toBeNull();
  expect(within(wrapper).getByRole('button', { name: 'Ubah' })).toBeInTheDocument();
  expect(within(wrapper).getByRole('button', { name: 'Aksi lainnya' })).toBeInTheDocument();
});

test('tanpa actionsTour tak ada atribut data-tour pada pembungkus aksi', () => {
  mockMatchMedia(true);
  render(<ViewPage title="X" actionItems={ITEMS(vi.fn(), vi.fn())} />);
  expect(document.querySelector('[data-tour]')).toBeNull();
});

test('R15: kerangka bleed ke tepi main (wide:), isi dan bar dipusatkan dengan PageContent, panel samping di tepi kanan', () => {
  mockMatchMedia(true);
  const { container } = render(
    <ViewPage title="Item" aside={<p>samping</p>} actionItems={ITEMS(vi.fn(), vi.fn())}>
      <p>isi</p>
    </ViewPage>,
  );
  const frame = container.querySelector('[data-headroom-frame]') as HTMLElement;
  for (const token of [
    'wide:-mx-[var(--main-pad)]',
    'wide:-mt-[var(--main-pad)]',
    'wide:-mb-[var(--main-pad)]',
  ]) {
    expect(frame.className).toContain(token);
  }
  // Isi terpusat berbatas lebar halaman (default = 7xl, bukan 5xl: keputusan pemilik K4).
  const isi = screen.getByText('isi').closest('.mx-auto') as HTMLElement;
  expect(isi.className).toContain('max-w-7xl');
  // Panel samping: garis kiri dan menempel, dua kolom lewat kueri wadah pada pembungkus badan (bukan pada frame/main).
  const aside = screen.getByText('samping').closest('aside') as HTMLElement;
  expect(aside.className).toContain('@3xl/view:border-l');
  expect((aside.firstElementChild as HTMLElement).className).toContain('@3xl/view:sticky');
  const body = aside.parentElement as HTMLElement;
  expect(body.className).toContain('@3xl/view:grid-cols-[minmax(0,1fr)_var(--aside-w)]');
  expect(body.parentElement?.className).toContain('@container/view');
  expect(frame.className).not.toContain('@container');
});

test('R15: bar tab mengisi lebar kolom kiri, tab pertama sejajar dengan isi terpusat', () => {
  mockMatchMedia(true);
  render(
    <ViewPage
      title="Item"
      aside={<p>samping</p>}
      tabs={[
        { id: 'detail', label: 'Detail', content: <p>isi detail</p> },
        { id: 'riwayat', label: 'Riwayat', content: <p>isi riwayat</p> },
      ]}
    />,
  );
  const list = screen.getByRole('tablist');
  expect(list.className).toContain('sticky');
  expect(list.className).toContain('w-full');
  expect(list.className).toContain('border-b');
  const trigger = screen.getByRole('tab', { name: 'Detail' });
  expect(trigger.parentElement?.className).toContain('mx-auto');
  expect(trigger.parentElement?.className).toContain('max-w-7xl');
  // Panel samping tidak berada di dalam kolom tab.
  expect(list.closest('aside')).toBeNull();
});

test('R15: lebar bergantung pageWidth: konten View memakai batas rute (narrow = 4xl)', () => {
  mockMatchMedia(true);
  render(
    <PageContainer width="narrow">
      <ViewPage title="Item">
        <p>isi sempit</p>
      </ViewPage>
    </PageContainer>,
  );
  expect((screen.getByText('isi sempit').closest('.mx-auto') as HTMLElement).className).toContain(
    'max-w-4xl',
  );
});

test('tinggi minimum badan dikurangi tinggi spanduk aplikasi (--banner-h), bukan hanya bar headroom', () => {
  mockMatchMedia(true);
  const bannerEl = document.createElement('div');
  bannerEl.setAttribute('data-app-banner', '');
  document.body.append(bannerEl);
  const spy = vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockReturnValue({ height: 36 } as DOMRect);
  try {
    const { container } = render(
      <ViewPage title="Item" aside={<p>samping</p>}>
        <p>isi</p>
      </ViewPage>,
    );
    const body = (container.querySelector('aside') as HTMLElement).parentElement as HTMLElement;
    expect(body.className).toContain('var(--banner-h,0px)');
    expect(body.style.getPropertyValue('--banner-h')).toBe('36px');
  } finally {
    spy.mockRestore();
    bannerEl.remove();
  }
});

test('tanpa spanduk --banner-h = 0px', () => {
  mockMatchMedia(true);
  const { container } = render(
    <ViewPage title="Item" aside={<p>samping</p>}>
      <p>isi</p>
    </ViewPage>,
  );
  const body = (container.querySelector('aside') as HTMLElement).parentElement as HTMLElement;
  expect(body.style.getPropertyValue('--banner-h')).toBe('0px');
});

test('banner tampil di atas isi, di dalam kolom kiri', () => {
  mockMatchMedia(true);
  render(
    <ViewPage title="Item" banner={<div>Dihapus</div>} aside={<p>samping</p>}>
      <p>isi</p>
    </ViewPage>,
  );
  const banner = screen.getByText('Dihapus');
  const isi = screen.getByText('isi');
  expect(banner.compareDocumentPosition(isi) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(banner.closest('aside')).toBeNull();
});

test('K9: bar judul selebar penuh dan ber-border, daftar tab setinggi 40 px, panel samping melebar di atas 1920 px', () => {
  mockMatchMedia(true);
  const { container } = render(
    <ViewPage
      title="Item"
      aside={<p>samping</p>}
      tabs={[
        { id: 'a', label: 'A', content: <p>isi a</p> },
        { id: 'b', label: 'B', content: <p>isi b</p> },
      ]}
    />,
  );
  const frame = container.querySelector('[data-headroom-frame]') as HTMLElement;
  expect(frame.className).toContain('min-[1921px]:[--aside-w:24rem]');
  const bar = screen
    .getByRole('heading', { level: 1, name: 'Item' })
    .closest('.sticky') as HTMLElement;
  expect(bar.className).toContain('border-b');
  expect(bar.className).not.toContain('wide:border-b');
  expect(bar.querySelector('[class*="max-w-"]')).toBeNull();
  const list = screen.getByRole('tablist');
  expect(list.className).toContain('group-data-horizontal/tabs:h-10');
  expect(list.className).not.toContain('h-auto');
});

test('ponsel: aside pindah ke bottom sheet dengan tombol pemicu di header halaman', async () => {
  window.innerWidth = 360;
  mockMatchMedia(false);
  const { container, rerender } = render(
    <ViewPage title="Item" aside={<p>info samping</p>}>
      <p>isi</p>
    </ViewPage>,
  );

  // Inline <aside> tidak dirender di ponsel; tombol Info tampil di header halaman.
  expect(container.querySelector('aside')).toBeNull();
  expect(screen.queryByText('info samping')).not.toBeInTheDocument();
  const trigger = screen.getByRole('button', { name: 'Info halaman' });
  expect(trigger.closest('[data-headroom-frame]')).not.toBeNull();

  // Klik tombol Info membuka bottom sheet berisi konten aside.
  await userEvent.click(trigger);
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveAttribute('data-side', 'bottom');
  expect(within(dialog).getByText('info samping')).toBeInTheDocument();

  // Tanpa aside: tombol Info halaman tidak tampil.
  rerender(
    <ViewPage title="Item">
      <p>isi</p>
    </ViewPage>,
  );
  expect(screen.queryByRole('button', { name: 'Info halaman' })).not.toBeInTheDocument();
});

test('leadActionId: satu aksi prioritas; aksi solid yang aktif mengalahkan Ubah, yang nonaktif tidak', () => {
  const onSelect = () => undefined;
  const edit = { id: 'edit', action: 'edit', primary: true, onSelect } as const;
  const done = { id: 'done', action: 'done', primary: true, onSelect } as const;
  const stock = { id: 'stock', action: 'stock', primary: true, onSelect, submenu: [edit] } as const;
  const off = { id: 'off', action: 'deactivate', primary: true, onSelect } as const;
  expect(leadActionId([off, edit])).toBe('edit');
  expect(leadActionId([done, edit])).toBeUndefined();
  expect(leadActionId([{ ...done, disabled: true }, edit])).toBe('edit');
  expect(leadActionId([stock, edit])).toBe('edit');
  expect(leadActionId([stock])).toBe('stock');
  // Aksi solid di luar batas tombol ponsel tersembunyi di menu, jadi tak mengalahkan Ubah.
  expect(leadActionId([off, edit, { ...done, id: 'done-3' }])).toBe('edit');
  expect(leadActionId([off])).toBeUndefined();
});

test.each([375, 1280])(
  'aksi prioritas solid sama di lebar %i px; aksi primary lain tetap outline',
  (width) => {
    const before = window.innerWidth;
    window.innerWidth = width;
    try {
      const onSelect = () => undefined;
      render(
        <ViewPage
          title="X"
          actionItems={[
            { id: 'edit', action: 'edit', primary: true, onSelect },
            { id: 'stickers', action: 'stickers', primary: true, onSelect },
          ]}
        />,
      );
      expect(screen.getByRole('button', { name: 'Ubah' })).toHaveAttribute('data-variant', 'solid');
      expect(screen.getByRole('button', { name: 'Tempel stiker' })).toHaveAttribute(
        'data-variant',
        'outline',
      );
    } finally {
      window.innerWidth = before;
    }
  },
);
