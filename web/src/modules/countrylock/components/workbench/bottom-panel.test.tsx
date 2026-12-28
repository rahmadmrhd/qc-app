import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { BottomPanel, type BottomPanelTab } from './bottom-panel';

function setup(
  tab: BottomPanelTab = 'hasil',
  patch: Partial<Parameters<typeof BottomPanel>[0]> = {},
) {
  const props = {
    tab,
    onTab: vi.fn(),
    counts: { log: 3, draft: 5 },
    maximized: false,
    onToggleMax: vi.fn(),
    onClose: vi.fn(),
    result: <div>isi hasil</div>,
    ssh: <div>isi ssh</div>,
    log: <div>isi log</div>,
    draft: <div>isi draft</div>,
    data: <div>isi data</div>,
    ...patch,
  };
  render(<BottomPanel {...props} />);
  return props;
}

test('tiga tab dirender: Hasil inject, Log, Draft Serial', () => {
  setup();
  expect(screen.getByRole('tab', { name: /^Hasil inject$/ })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: /^Log/ })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: /^Draft Serial/ })).toBeInTheDocument();
  expect(screen.getAllByRole('tab')).toHaveLength(3);
});

test('hitungan ditampilkan pada tab log dan draft', () => {
  setup();
  const logTab = screen.getByRole('tab', { name: /^Log/ });
  expect(logTab).toHaveTextContent('3');
  const draftTab = screen.getByRole('tab', { name: /^Draft Serial/ });
  expect(draftTab).toHaveTextContent('5');
  const resultTab = screen.getByRole('tab', { name: /^Hasil inject$/ });
  expect(resultTab).not.toHaveTextContent('3');
});

test('tab aktif menentukan panel yang terlihat; lainnya tersembunyi tapi tetap terpasang', () => {
  setup('draft');
  expect(screen.getByText('isi draft')).toBeVisible();
  expect(screen.getByText('isi hasil')).not.toBeVisible();
  expect(screen.getByText('isi log')).not.toBeVisible();
  expect(screen.getByText('isi data')).not.toBeVisible();
});

test('klik tab memanggil onTab dengan id tab itu', async () => {
  const props = setup('hasil');
  await userEvent.click(screen.getByRole('tab', { name: /^Log/ }));
  expect(props.onTab).toHaveBeenCalledWith('log');
});

test('maximized menandai wadah lewat data-maximized', () => {
  setup('hasil', { maximized: true });
  expect(document.querySelector('[data-slot="workbench-bottom-panel"]')).toHaveAttribute(
    'data-maximized',
    'true',
  );
});

test('tombol tutup memanggil onClose', async () => {
  const props = setup();
  await userEvent.click(screen.getByRole('button', { name: 'Tutup panel bawah' }));
  expect(props.onClose).toHaveBeenCalledTimes(1);
});

test('tombol perbesar memanggil onToggleMax; label berubah menurut maximized', async () => {
  const props = setup('hasil', { maximized: false });
  const button = screen.getByRole('button', { name: 'Perbesar panel bawah' });
  await userEvent.click(button);
  expect(props.onToggleMax).toHaveBeenCalledTimes(1);
});

test('maximized=true: tombol berlabel "Kembalikan ukuran panel bawah"', () => {
  setup('hasil', { maximized: true });
  expect(screen.getByRole('button', { name: 'Kembalikan ukuran panel bawah' })).toBeInTheDocument();
});

test('tab Hasil inject: data perangkat dan status di kiri, hanya log SSH di kanan', () => {
  setup('hasil');
  const left = screen.getByRole('region', { name: 'Data perangkat' });
  expect(left).toHaveTextContent('isi hasil');
  expect(left).toHaveTextContent('isi data');
  expect(screen.getByRole('region', { name: 'Log SSH inject' })).toHaveTextContent(/^isi ssh$/);
});
