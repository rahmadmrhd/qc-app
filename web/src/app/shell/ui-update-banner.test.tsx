import type { UiUpdateInfo } from '@countrylock/bridge-contract';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { resetUiUpdateStore, startUiUpdateWatch } from '@/app/ui-update-store';
import { createFakeBridge } from '@/modules/countrylock/fake-bridge';
import { UiUpdateBanner } from './ui-update-banner';

afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
  delete (window as unknown as { qcBridge?: unknown }).qcBridge;
  resetUiUpdateStore();
});

function setBridge(overrides: Parameters<typeof createFakeBridge>[0] = {}) {
  let emit: (info: UiUpdateInfo) => void = () => undefined;
  let subscriptions = 0;
  const bridge = createFakeBridge({
    ...overrides,
    ui: {
      onUpdateReady: (cb) => {
        subscriptions += 1;
        emit = cb;
        return () => undefined;
      },
      ...overrides.ui,
    },
  });
  (window as unknown as { qcBridge?: unknown }).qcBridge = bridge;
  return {
    emit: (info: UiUpdateInfo) => act(() => emit(info)),
    subscriptions: () => subscriptions,
  };
}

test('di peramban tidak menampilkan apa pun', () => {
  const { container } = render(<UiUpdateBanner />);
  expect(container).toBeEmptyDOMElement();
});

test('desktop: tersembunyi sampai bundel UI baru siap, lalu menampilkan spanduk dan tombol Muat ulang', async () => {
  const reload = vi.fn(async () => undefined);
  const { emit } = setBridge({ ui: { reload } });
  render(<UiUpdateBanner />);
  expect(screen.queryByText(/versi ui baru tersedia/i)).not.toBeInTheDocument();

  emit({ uiVersion: 'v2' });
  expect(await screen.findByText(/versi ui baru tersedia/i)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Muat ulang' }));
  expect(reload).toHaveBeenCalledTimes(1);
});

test('desktop: muat ulang gagal menampilkan galat dan tombol dapat dicoba lagi', async () => {
  const reload = vi.fn(async () => {
    throw new Error('ipc');
  });
  const { emit } = setBridge({ ui: { reload } });
  render(<UiUpdateBanner />);
  emit({ uiVersion: 'v2' });
  await userEvent.click(await screen.findByRole('button', { name: 'Muat ulang' }));
  expect(await screen.findByText(/muat ulang gagal/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeEnabled();
});

test('N3: pengumuman yang datang sebelum spanduk terpasang tetap tampil saat dipasang', async () => {
  const { emit } = setBridge();
  startUiUpdateWatch(); // seperti main.tsx saat aplikasi start
  emit({ uiVersion: 'v2' }); // halaman /login: spanduk belum ada
  render(<UiUpdateBanner />);
  expect(await screen.findByText(/versi ui baru tersedia/i)).toBeInTheDocument();
});

test('N3: pindah halaman (spanduk di-mount ulang) tidak menghilangkan keadaan siap', async () => {
  const { emit, subscriptions } = setBridge();
  const first = render(<UiUpdateBanner />);
  emit({ uiVersion: 'v2' });
  expect(await screen.findByText(/versi ui baru tersedia/i)).toBeInTheDocument();
  first.unmount();

  render(<UiUpdateBanner />);
  expect(await screen.findByText(/versi ui baru tersedia/i)).toBeInTheDocument();
  // Satu langganan untuk seluruh sesi, bukan satu per mount.
  startUiUpdateWatch();
  expect(subscriptions()).toBe(1);
});

test('N6: jembatan v2 (tanpa bridge.ui) tidak melempar dan tidak menampilkan spanduk', () => {
  const bridge = createFakeBridge({ version: 2 }) as unknown as Record<string, unknown>;
  bridge.ui = undefined;
  (window as unknown as { qcBridge?: unknown }).qcBridge = bridge;
  const { container } = render(<UiUpdateBanner />);
  expect(container).toBeEmptyDOMElement();
});

test('N6: versi 3 tetapi bridge.ui tak lengkap diabaikan', () => {
  const bridge = createFakeBridge() as unknown as Record<string, unknown>;
  bridge.ui = {};
  (window as unknown as { qcBridge?: unknown }).qcBridge = bridge;
  const { container } = render(<UiUpdateBanner />);
  expect(container).toBeEmptyDOMElement();
});

describe('dipasang otomatis (keputusan pemilik 2026-12-24)', () => {
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  function setupAuto(reload = vi.fn(async () => undefined)) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { emit } = setBridge({ ui: { reload } });
    const view = render(<UiUpdateBanner />);
    emit({ uiVersion: 'v2' });
    return { reload, emit, view };
  }

  test('tanpa pekerjaan yang berjalan: dimuat ulang sendiri dalam beberapa detik', async () => {
    const { reload } = setupAuto();
    await pass(4_000);
    expect(reload).toHaveBeenCalled();
  });

  test('menunggu formulir yang belum disimpan, dialog terbuka, dan ketikan terakhir', async () => {
    function DirtyForm() {
      useUnsavedChanges(true);
      return null;
    }
    const form = render(<DirtyForm />);
    const { reload } = setupAuto();
    await pass(5_000);
    expect(reload).not.toHaveBeenCalled();
    form.unmount();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    await pass(5_000);
    expect(reload).not.toHaveBeenCalled();
    dialog.remove();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    await pass(1_000);
    expect(reload).not.toHaveBeenCalled();
    await pass(3_000);
    expect(reload).toHaveBeenCalled();
  });

  test('versi yang sudah pernah dicoba tidak dimuat ulang berulang-ulang; tombol tetap ada', async () => {
    const first = setupAuto();
    await pass(4_000);
    expect(first.reload).toHaveBeenCalled();
    window.dispatchEvent(new Event('pagehide'));
    first.view.unmount();
    resetUiUpdateStore();
    // Halaman dimuat ulang tetapi versi yang sama diumumkan lagi.
    const second = setupAuto();
    await pass(10_000);
    expect(second.reload).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeEnabled();
    second.emit({ uiVersion: 'v3' });
    await pass(4_000);
    expect(second.reload).toHaveBeenCalled();
  });

  test('ditunda proses utama (inject berjalan): dicoba lagi', async () => {
    const { reload } = setupAuto();
    await pass(12_000);
    expect(reload.mock.calls.length).toBeGreaterThan(1);
  });
});
