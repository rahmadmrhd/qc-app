import type { MeDto } from '@shared/contract';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { GuideEntry } from '@/modules/guide/lib/types';

const state = vi.hoisted(() => ({
  offers: [] as { entry: GuideEntry; stepCount: number }[],
  ready: true,
  path: '/',
  injecting: false,
}));
vi.mock('@/modules/countrylock/lib/runtime-store', () => ({
  useCountryLockInjecting: () => state.injecting,
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...props }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useRouter: () => ({ navigate: () => Promise.resolve() }),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) =>
    select({ location: { pathname: state.path } }),
  useMatchRoute:
    () =>
    ({ to, fuzzy }: { to: string; fuzzy?: boolean }) =>
      fuzzy ? state.path.startsWith(to) : state.path === to,
}));
vi.mock('@/modules/auth/use-me', () => ({
  useMe: () =>
    ({
      email: 'a@qc.local',
      name: 'A',
      isSuperAdmin: false,
      permissions: { item: 'view', sticker: 'view', countrylock: 'view' },
      locations: [],
      businessUnits: [],
      sharedAccount: false,
    }) as unknown as MeDto,
}));
vi.mock('@/modules/location/active-locations-context', () => ({
  useActiveLocations: () => ({ available: [], selectedIds: [], toggle: () => undefined }),
}));
vi.mock('@/modules/guide/lib/use-offered-guides', () => ({
  useOfferedGuides: () => ({ ready: state.ready, offers: state.ready ? state.offers : [] }),
}));

import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppSidebar } from './app-sidebar';
import { SIDEBAR_STORAGE_KEY } from './sidebar-state';

function offer(id: string, halaman: string): { entry: GuideEntry; stepCount: number } {
  return {
    entry: { id, kind: 'dasar', status: 'disimpan', version: 1, title: id, halaman, steps: [] },
    stepCount: 2,
  };
}

function Tree({ open = true }: { open?: boolean }) {
  return (
    <TooltipProvider>
      <SidebarProvider open={open}>
        <AppSidebar />
      </SidebarProvider>
    </TooltipProvider>
  );
}

function renderSidebar(open = true) {
  return render(<Tree open={open} />);
}

beforeEach(() => {
  localStorage.clear();
  state.path = '/';
  state.offers = [];
  state.ready = true;
  state.injecting = false;
  window.matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

describe('AppSidebar titik panduan', () => {
  beforeEach(() => {
    // Submenu Item terbuka karena rute aktif berada di bawahnya (pilihan submenu tak lagi disimpan).
    state.path = '/item';
  });

  test('titik muncul pada item yang punya panduan belum selesai, tidak pada item lain', () => {
    state.offers = [offer('item-dasar', '/item')];
    renderSidebar();
    const dataItem = screen.getByRole('link', { name: /Daftar Tipe/ });
    expect(within(dataItem).getByLabelText('Ada panduan')).toBeInTheDocument();
    const merk = screen.getByRole('link', { name: /Merk/ });
    expect(within(merk).queryByLabelText('Ada panduan')).toBeNull();
  });

  test('titik hilang setelah panduan selesai (tak lagi ditawarkan)', () => {
    state.offers = [offer('item-dasar', '/item')];
    const view = renderSidebar();
    expect(screen.getAllByLabelText('Ada panduan').length).toBeGreaterThan(0);
    state.offers = [];
    view.rerender(<Tree />);
    expect(screen.queryByLabelText('Ada panduan')).toBeNull();
  });

  test('tanpa penawaran atau belum ready: tidak ada titik', () => {
    state.ready = false;
    state.offers = [offer('item-dasar', '/item')];
    renderSidebar();
    expect(screen.queryByLabelText('Ada panduan')).toBeNull();
  });
});

describe('AppSidebar submenu', () => {
  test('klik induk membuka submenu sementara dan TIDAK menyimpannya ke qc.sidebar', async () => {
    renderSidebar();
    expect(screen.queryByRole('link', { name: 'Merk' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Tipe' }));
    expect(await screen.findByRole('link', { name: 'Daftar Tipe' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Merk' })).toBeInTheDocument();
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBeNull();
  });

  test('rute aktif di bawah induk membuatnya terbuka walau tak tersimpan', () => {
    state.path = '/item/brands';
    renderSidebar();
    expect(screen.getByRole('link', { name: 'Merk' })).toBeInTheDocument();
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBeNull();
  });

  test('induk yang dibuka pengguna menutup lagi saat rute berubah; hanya induk aktif yang terbuka', async () => {
    state.path = '/';
    const view = renderSidebar();
    await userEvent.click(screen.getByRole('button', { name: 'Tipe' }));
    expect(await screen.findByRole('link', { name: 'Merk' })).toBeInTheDocument();
    // Pindah ke rute yang BUKAN di bawah Item: submenu Item yang dibuka sementara menutup lagi.
    state.path = '/serial';
    view.rerender(<Tree />);
    expect(screen.queryByRole('link', { name: 'Merk' })).toBeNull();
  });

  test('butir induk bukan tautan (tanpa href)', () => {
    renderSidebar();
    expect(screen.queryByRole('link', { name: 'Tipe' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Tipe' })).not.toHaveAttribute('href');
  });

  test('mode ikon: Enter pada induk membuka menu anak, Escape menutupnya', async () => {
    // Pengguna Stiker (sticker view) memuat induk Stiker dengan Katalog dan Jenis.
    renderSidebar(false);
    const parent = screen.getByRole('button', { name: 'Stiker' });
    parent.focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('menuitem', { name: /Katalog/ })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: /Katalog/ })).toBeNull());
  });

  test('mode ikon: anak di popover memakai tautan yang sama dan ditandai aktif', async () => {
    state.path = '/sticker';
    renderSidebar(false);
    const parent = screen.getByRole('button', { name: 'Stiker' });
    parent.focus();
    await userEvent.keyboard('{Enter}');
    const active = await screen.findByRole('menuitem', { name: /Katalog/ });
    const link = active.querySelector('[data-active]') ?? active;
    expect(link).toHaveAttribute('data-active');
    expect(link.className).toContain('data-[active]:bg-accent');
  });

  test('titik panduan pada induk bila salah satu anak punya panduan', () => {
    state.offers = [offer('item-dasar', '/item/brands')];
    renderSidebar();
    const parent = screen.getByRole('button', { name: /Tipe/ });
    expect(within(parent).getByLabelText('Ada panduan')).toBeInTheDocument();
  });
});

test('butir Country Lock ditandai hanya selagi ada perangkat yang di-inject', () => {
  const view = renderSidebar();
  expect(screen.queryByLabelText('Sedang inject')).toBeNull();
  state.injecting = true;
  view.rerender(<Tree />);
  const item = screen.getByRole('link', { name: /Country Lock/ });
  expect(within(item).getByLabelText('Sedang inject')).toBeInTheDocument();
});
