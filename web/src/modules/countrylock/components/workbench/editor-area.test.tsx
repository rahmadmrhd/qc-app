import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { EditorArea, type EditorAreaProps } from './editor-area';

function setup(patch: Partial<EditorAreaProps> = {}) {
  const props: EditorAreaProps = {
    multi: false,
    showPanelButton: false,
    onShowPanel: vi.fn(),
    showWeb: true,
    onToggleWeb: vi.fn(),
    web: <div>isi web</div>,
    ...patch,
  };
  render(<EditorArea {...props} />);
  return props;
}

test('toolbar selalu dirender, terlepas dari mode', () => {
  setup({ multi: false });
  expect(screen.getByRole('button', { name: /panel web/i })).toBeInTheDocument();
  setup({ multi: true, deviceTable: <div>tabel</div> });
  expect(screen.getAllByRole('button', { name: /panel web/i }).length).toBeGreaterThan(0);
});

test('showPanelButton=true merender "Tampilkan panel kontrol" sebagai elemen PERTAMA toolbar, sebelum tombol mata', () => {
  setup({ showPanelButton: true });
  const toolbar = screen.getByRole('toolbar');
  const buttons = [...toolbar.querySelectorAll('button')];
  const first = buttons[0];
  expect(first).toBeDefined();
  expect(first).toHaveTextContent('Tampilkan panel kontrol');
  const eyeButton = screen.getByRole('button', { name: /panel web/i });
  expect(
    (first as HTMLElement).compareDocumentPosition(eyeButton) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test('showPanelButton=false tidak merender tombol "Tampilkan panel kontrol" sama sekali', () => {
  setup({ showPanelButton: false });
  expect(screen.queryByText('Tampilkan panel kontrol')).not.toBeInTheDocument();
});

test('klik tombol "Tampilkan panel kontrol" memanggil onShowPanel', async () => {
  const props = setup({ showPanelButton: true });
  await userEvent.click(screen.getByRole('button', { name: 'Tampilkan panel kontrol' }));
  expect(props.onShowPanel).toHaveBeenCalledOnce();
});

test('tombol mata memanggil onToggleWeb saat diklik', async () => {
  const props = setup();
  await userEvent.click(screen.getByRole('button', { name: /panel web/i }));
  expect(props.onToggleWeb).toHaveBeenCalledOnce();
});

test('showWeb=false: tombol mata aria-pressed="false" dan judul "Tampilkan panel web"', () => {
  setup({ showWeb: false });
  const button = screen.getByRole('button', { name: 'Tampilkan panel web' });
  expect(button).toHaveAttribute('aria-pressed', 'false');
});

test('showWeb=true: tombol mata aria-pressed="true" dan judul "Sembunyikan panel web"', () => {
  setup({ showWeb: true });
  const button = screen.getByRole('button', { name: 'Sembunyikan panel web' });
  expect(button).toHaveAttribute('aria-pressed', 'true');
});

test('Tunggal (multi=false): deviceTable tidak dirender sama sekali', () => {
  setup({
    multi: false,
    deviceTable: <div data-testid="tabel-perangkat">tabel</div>,
    web: <div>web</div>,
  });
  expect(screen.queryByTestId('tabel-perangkat')).not.toBeInTheDocument();
  expect(screen.getByText('web')).toBeInTheDocument();
});

test('Multi: deviceTable dirender lalu web, keduanya DI BAWAH toolbar', () => {
  setup({
    multi: true,
    deviceTable: <div data-testid="tabel-perangkat">tabel</div>,
    web: <div data-testid="web-pane">web</div>,
  });
  const table = screen.getByTestId('tabel-perangkat');
  const web = screen.getByTestId('web-pane');
  expect(table).toBeInTheDocument();
  expect(web).toBeInTheDocument();
  // deviceTable mendahului web di DOM.
  expect(table.compareDocumentPosition(web) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const toolbar = screen.getByRole('toolbar');
  expect(toolbar.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
