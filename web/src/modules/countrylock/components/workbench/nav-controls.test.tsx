import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { DEFAULT_LAYOUT } from '../../lib/layout-prefs';
import type { WorkbenchLayout } from '../../use-workbench-layout';
import { NavControls, type NavControlsProps } from './nav-controls';

function layoutOf(preset: WorkbenchLayout['prefs']['preset'] = 'Standar'): WorkbenchLayout {
  return {
    prefs: { ...DEFAULT_LAYOUT, preset },
    applyPreset: vi.fn(),
    setFlag: vi.fn(),
    setSizes: vi.fn(),
    setBottomTab: vi.fn(),
    reset: vi.fn(),
  };
}

function setup(patch: Partial<NavControlsProps> = {}) {
  const props: NavControlsProps = {
    mode: 'single',
    onModeChange: vi.fn(),
    modeLocked: false,
    lockedMessage: 'Inject sedang berjalan. Hentikan dulu sebelum ganti mode.',
    layout: layoutOf(),
    range: 'wide',
    onOpenPalette: vi.fn(),
    onSaveLayout: vi.fn(),
    notify: vi.fn(),
    ...patch,
  };
  render(<NavControls {...props} />);
  return props;
}

test('tombol ganda mode: aria-pressed mengikuti mode dan klik Multi memanggil onModeChange', async () => {
  const props = setup();
  const group = screen.getByRole('group', { name: 'Mode inject' });
  expect(group).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tunggal' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Multi' })).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(screen.getByRole('button', { name: 'Multi' }));
  expect(props.onModeChange).toHaveBeenCalledWith('multi');
});

test('klik mode yang sedang aktif tidak memanggil apa pun', async () => {
  const props = setup();
  await userEvent.click(screen.getByRole('button', { name: 'Tunggal' }));
  expect(props.onModeChange).not.toHaveBeenCalled();
  expect(props.notify).not.toHaveBeenCalled();
});

test('modeLocked: klik Multi tidak mengganti mode dan memunculkan pesan', async () => {
  const props = setup({ modeLocked: true });
  await userEvent.click(screen.getByRole('button', { name: 'Multi' }));
  expect(props.onModeChange).not.toHaveBeenCalled();
  expect(props.notify).toHaveBeenCalledWith(props.lockedMessage);
});

test('tombol Layout menampilkan nama preset dan menu memuat preset, kotak centang, simpan, dan atur ulang', async () => {
  const props = setup({ layout: layoutOf('Kustom') });
  const trigger = screen.getByRole('button', { name: 'Layout: Kustom' });
  expect(trigger).toHaveTextContent('Layout: Kustom');
  await userEvent.click(trigger);
  expect(screen.getByRole('menuitemradio', { name: 'Standar' })).toBeInTheDocument();
  expect(screen.getByRole('menuitemradio', { name: 'Fokus penampil' })).toBeInTheDocument();
  expect(screen.getByRole('menuitemradio', { name: 'Ringkas' })).toBeInTheDocument();
  expect(screen.getByRole('menuitemcheckbox', { name: /Panel kontrol/ })).toBeInTheDocument();
  expect(screen.getByRole('menuitemcheckbox', { name: /Panel bawah/ })).toBeInTheDocument();
  expect(screen.getByRole('menuitemcheckbox', { name: /Panel web/ })).toBeInTheDocument();
  expect(screen.getByRole('menuitemcheckbox', { name: /Bilah status/ })).toBeInTheDocument();
  // Urutan: Panel kontrol, Panel bawah, Panel web, Bilah status.
  const checkboxes = screen.getAllByRole('menuitemcheckbox');
  expect(checkboxes.map((item) => item.textContent)).toEqual([
    'Panel kontrolCtrl+Alt+B',
    'Panel bawahCtrl+J',
    'Panel web',
    'Bilah status',
  ]);
  expect(screen.getByRole('menuitem', { name: 'Simpan susunan saat ini…' })).toBeInTheDocument();
  expect(screen.getByRole('menuitem', { name: 'Atur ulang ke bawaan' })).toBeInTheDocument();
  // Menu Layout tidak pernah memuat butir pengganti mode.
  expect(screen.queryByRole('menuitem', { name: /Tunggal|Multi/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('menuitemradio', { name: /Tunggal|Multi/ })).not.toBeInTheDocument();
  expect(props.layout.applyPreset).not.toHaveBeenCalled();
});

test('memilih preset memanggil applyPreset', async () => {
  const props = setup();
  await userEvent.click(screen.getByRole('button', { name: 'Layout: Standar' }));
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'Fokus penampil' }));
  expect(props.layout.applyPreset).toHaveBeenCalledWith('Fokus penampil');
});

test('mencentang/melepas bagian memanggil setFlag', async () => {
  const props = setup();
  await userEvent.click(screen.getByRole('button', { name: 'Layout: Standar' }));
  await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Panel bawah/ }));
  expect(props.layout.setFlag).toHaveBeenCalledWith('showBottom', false);
});

test('mencentang/melepas Panel web memanggil setFlag', async () => {
  const props = setup();
  await userEvent.click(screen.getByRole('button', { name: 'Layout: Standar' }));
  await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Panel web/ }));
  expect(props.layout.setFlag).toHaveBeenCalledWith('showWeb', false);
});

test('simpan susunan dan atur ulang', async () => {
  const props = setup();
  await userEvent.click(screen.getByRole('button', { name: 'Layout: Standar' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Simpan susunan saat ini…' }));
  expect(props.onSaveLayout).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole('button', { name: 'Layout: Standar' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Atur ulang ke bawaan' }));
  expect(props.layout.reset).toHaveBeenCalledTimes(1);
});

test('tombol palet memanggil onOpenPalette', async () => {
  const props = setup();
  await userEvent.click(screen.getByRole('button', { name: 'Palet perintah' }));
  expect(props.onOpenPalette).toHaveBeenCalledTimes(1);
});

test('rentang small: label teks disembunyikan, nama tetap ada di aria-label', () => {
  setup({ range: 'small' });
  expect(screen.queryByText('Tunggal')).not.toBeInTheDocument();
  expect(screen.queryByText('Multi')).not.toBeInTheDocument();
  expect(screen.queryByText(/^Layout:/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tunggal' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Multi' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Layout: Standar' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Palet perintah' })).toBeInTheDocument();
});

test('multiAvailable tak diisi (bawaan true): tombol "Multi" tetap tampil (Task 9)', () => {
  setup();
  expect(screen.getByRole('button', { name: 'Multi' })).toBeInTheDocument();
});

test('multiAvailable=false (jembatan tanpa mesin Multi): tombol "Multi" tidak dirender sama sekali', () => {
  setup({ multiAvailable: false });
  expect(screen.getByRole('button', { name: 'Tunggal' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Multi' })).not.toBeInTheDocument();
});
