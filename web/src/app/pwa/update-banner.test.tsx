import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PwaDownloadChip } from '../shell/pwa-download-chip';
import { resetBusyForTests } from './busy';
import { resetSafeReloadForTests } from './safe-reload';
import { resetUnsavedChangesForTests, useUnsavedChanges } from './unsaved-changes';
import {
  notifyChunkLoadFailure,
  notifyNavigation,
  type RegisterSW,
  resetPwaUpdateForTests,
  startPwaUpdates,
  usePwaUpdate,
} from './update';
import { PwaUpdateBanner } from './update-banner';

type Listener = (event?: unknown) => void;

function fakeWorker() {
  const listeners = new Set<() => void>();
  const worker = {
    state: 'installing',
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  return {
    worker: worker as unknown as ServiceWorker,
    setState: (next: string) => {
      worker.state = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

// Memulai pemeriksaan pembaruan dengan register dan jendela palsu. `announce` meniru pustaka yang memanggil
// onNeedRefresh untuk SW yang menunggu; `registration.waiting` dapat diganti untuk meniru deploy berikutnya.
function startFake() {
  const updateSW = vi.fn(async (_reload?: boolean) => undefined);
  const reload = vi.fn();
  const store = new Map<string, string>();
  const listeners = new Map<string, Set<Listener>>();
  const add = (type: string, listener: Listener) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)?.add(listener);
  };
  const remove = (type: string, listener: Listener) => listeners.get(type)?.delete(listener);
  const update = vi.fn().mockResolvedValue(undefined);
  const registration = {
    update,
    waiting: { name: 'sw1' },
  } as unknown as ServiceWorkerRegistration & {
    waiting: unknown;
  };
  let options: Parameters<RegisterSW>[0] = {};
  const register: RegisterSW = (given) => {
    options = given;
    return updateSW;
  };
  startPwaUpdates({
    register,
    win: {
      navigator: { serviceWorker: { addEventListener: add, removeEventListener: remove } },
      document: { addEventListener: add, removeEventListener: remove },
      addEventListener: add,
      removeEventListener: remove,
      location: { reload },
      sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
        removeItem: (key: string) => void store.delete(key),
      },
      setInterval: () => 0,
      clearInterval: () => undefined,
      setTimeout: (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms),
      clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
    } as unknown as Window,
  });
  options.onRegisteredSW?.('/sw.js', registration);
  return {
    updateSW,
    reload,
    update,
    registration,
    announce: () => act(() => options.onNeedRefresh?.()),
    // Halaman rusak: spanduk tampil karena pembaruan tidak bisa selesai diam-diam.
    breakPage: () => act(() => notifyChunkLoadFailure()),
    fire: (type: string, event?: unknown) =>
      act(async () => {
        for (const listener of listeners.get(type) ?? []) listener(event);
      }),
  };
}

function Dirty() {
  useUnsavedChanges(true);
  return null;
}

/** Pindah halaman lalu menunggu permintaannya reda (jeda sebelum SW baru diaktifkan). */
function pindahHalaman() {
  act(() => {
    notifyNavigation();
    vi.advanceTimersByTime(1_500);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  resetPwaUpdateForTests();
  resetSafeReloadForTests();
  resetBusyForTests();
  resetUnsavedChangesForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

test('tanpa pembaruan tidak merender apa pun', () => {
  startFake();
  const { container } = render(<PwaUpdateBanner />);
  expect(container).toBeEmptyDOMElement();
});

test('versi baru siap tetapi belum aman: tanpa spanduk; muat ulang otomatis menunggu aman', () => {
  const fake = startFake();
  const { container } = render(
    <>
      <Dirty />
      <PwaUpdateBanner />
    </>,
  );
  fake.announce();
  expect(container).toBeEmptyDOMElement();
  pindahHalaman();
  expect(fake.updateSW).not.toHaveBeenCalled();
});

test('versi baru: menampilkan teks dan tombol Muat ulang', () => {
  const fake = startFake();
  render(<PwaUpdateBanner />);
  fake.breakPage();
  expect(screen.getByText('Ada versi baru')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeInTheDocument();
  expect(screen.queryByText(/belum disimpan/i)).not.toBeInTheDocument();
});

test('ada formulir belum disimpan: spanduk memperingatkan perubahan akan hilang', () => {
  const fake = startFake();
  render(
    <>
      <Dirty />
      <PwaUpdateBanner />
    </>,
  );
  fake.breakPage();
  expect(screen.getByText(/formulir yang belum disimpan/i)).toBeInTheDocument();
  expect(screen.getByText(/hilang bila dimuat ulang/i)).toBeInTheDocument();
});

test('tombol Muat ulang memanggil updateSW(true) tepat sekali; tidak pernah otomatis', async () => {
  const fake = startFake();
  render(<PwaUpdateBanner />);
  fake.breakPage();
  expect(fake.updateSW).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Muat ulang' }));
  expect(fake.updateSW).toHaveBeenCalledTimes(1);
  expect(fake.updateSW).toHaveBeenCalledWith(true);
});

test('tata letak tetap di bawah dan muat di layar sempit', () => {
  const fake = startFake();
  render(<PwaUpdateBanner />);
  fake.breakPage();
  const banner = screen.getByTestId('pwa-update-banner');
  expect(banner.className).toMatch(/\bfixed\b/);
  // Di atas bar aksi ponsel (Simpan): spanduk siap pakai tidak dapat ditutup.
  expect(banner.className).toContain('--action-bar-h');
  expect(banner.className).toMatch(/\binset-x-\d/);
  expect(banner.className).toMatch(/\bmax-w-/);
});

test('B4/N1: selama menunggu, Muat ulang menampilkan Memuat… (aria-disabled)', async () => {
  const fake = startFake();
  render(<PwaUpdateBanner />);
  fake.breakPage();
  await userEvent.click(screen.getByRole('button', { name: 'Muat ulang' }));
  const busy = screen.getByRole('button', { name: 'Memuat…' });
  expect(busy).toHaveAttribute('aria-disabled', 'true');
  expect(busy).not.toBeDisabled();
  await userEvent.click(busy);
  expect(fake.updateSW).toHaveBeenCalledTimes(1);
  await fake.fire('controllerchange');
  expect(fake.reload).toHaveBeenCalledTimes(1);
});

test('versi baru masih diunduh: bilah progres tampil, Muat ulang belum bisa ditekan, tanpa opsi Nanti', async () => {
  const fake = startFake();
  const installing = fakeWorker();
  Object.assign(fake.registration, { waiting: null, installing: installing.worker });
  render(<PwaUpdateBanner />);
  fake.breakPage();
  const button = screen.getByRole('button', { name: 'Mengunduh…' });
  expect(button).toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByRole('progressbar', { name: 'Mengunduh versi baru' })).toBeInTheDocument();
  await userEvent.click(button);
  expect(fake.reload).not.toHaveBeenCalled();
  expect(button).toHaveTextContent('Mengunduh…');
  expect(screen.queryByRole('button', { name: 'Nanti' })).not.toBeInTheDocument();
});

test('halaman rusak yang menunggu unduhan secara otomatis: bilah progres tampil', () => {
  const fake = startFake();
  Object.assign(fake.registration, { waiting: null, installing: fakeWorker().worker });
  render(<PwaUpdateBanner />);
  fake.breakPage();
  pindahHalaman();
  expect(screen.getByRole('button', { name: 'Memuat…' })).toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByRole('progressbar', { name: 'Mengunduh versi baru' })).toBeInTheDocument();
  expect(screen.getByText(/dimuat ulang sendiri/)).toBeInTheDocument();
});

test('Sembunyikan selama unduhan: pindah ke ikon header, dapat dibuka lagi, dan kembali sendiri setelah selesai', async () => {
  const fake = startFake();
  const installing = fakeWorker();
  Object.assign(fake.registration, { waiting: null, installing: installing.worker });
  render(
    <>
      <PwaDownloadChip />
      <PwaUpdateBanner />
    </>,
  );
  fake.breakPage();
  const chip = () => screen.queryByRole('button', { name: /^Mengunduh versi baru/ });
  expect(chip()).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Sembunyikan' }));
  expect(screen.queryByTestId('pwa-update-banner')).not.toBeInTheDocument();
  expect(chip()).toHaveFocus();
  await userEvent.click(chip() as HTMLElement);
  expect(screen.getByTestId('pwa-update-banner')).toHaveFocus();
  expect(chip()).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Sembunyikan' }));
  Object.assign(fake.registration, { waiting: installing.worker, installing: null });
  act(() => installing.setState('installed'));
  expect(chip()).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Sembunyikan' })).not.toBeInTheDocument();
});

test('Sembunyikan saat muat ulang tertunda membatalkannya: isian yang dibuat sesudahnya tidak hilang', async () => {
  const fake = startFake();
  const installing = fakeWorker();
  Object.assign(fake.registration, { waiting: null, installing: null });
  // Pemeriksaan versi belum selesai saat Muat ulang ditekan; SW baru muncul sesudahnya.
  let found: () => void = () => undefined;
  fake.update.mockReturnValue(new Promise<void>((resolve) => (found = resolve)));
  render(<PwaUpdateBanner />);
  fake.breakPage();
  await userEvent.click(screen.getByRole('button', { name: 'Muat ulang' }));
  Object.assign(fake.registration, { installing: installing.worker });
  await act(async () => found());
  expect(screen.getByRole('button', { name: 'Memuat…' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Sembunyikan' }));
  Object.assign(fake.registration, { waiting: installing.worker, installing: null });
  act(() => installing.setState('installed'));
  expect(fake.updateSW).not.toHaveBeenCalled();
  expect(fake.reload).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeInTheDocument();
});

test('spanduk tersembunyi tampil lagi bila unduhan gagal, ada unduhan versi lain, atau Muat ulang diminta dari spanduk lain', async () => {
  const fake = startFake();
  const first = fakeWorker();
  Object.assign(fake.registration, { waiting: null, installing: first.worker });
  render(<PwaUpdateBanner />);
  fake.breakPage();
  await act(async () => undefined);
  const banner = () => screen.queryByTestId('pwa-update-banner');
  await userEvent.click(screen.getByRole('button', { name: 'Sembunyikan' }));
  expect(banner()).not.toBeInTheDocument();
  act(() => first.setState('redundant'));
  expect(banner()).toBeInTheDocument();
  Object.assign(fake.registration, { installing: fakeWorker().worker });
  await act(async () => notifyChunkLoadFailure());
  await userEvent.click(screen.getByRole('button', { name: 'Sembunyikan' }));
  expect(banner()).not.toBeInTheDocument();
  const { result } = renderHook(() => usePwaUpdate());
  act(() => result.current.reload());
  expect(banner()).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Memuat…' })).toBeInTheDocument();
});
