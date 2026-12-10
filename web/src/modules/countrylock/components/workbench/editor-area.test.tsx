import { render, screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { EditorArea, type EditorAreaProps, tablePercentOf } from './editor-area';

test('tablePercentOf: rasio prefs (0.4-0.8) -> persen ResizablePanel.defaultSize, mengikuti prefs.sizes.multi (fix item 4), bukan rasio tetap 42/58 lama', () => {
  expect(tablePercentOf(0.58)).toBe(58);
  expect(tablePercentOf(0.4)).toBe(40);
  expect(tablePercentOf(0.8)).toBe(80);
  expect(tablePercentOf(0.7)).toBe(70);
});

function setup(patch: Partial<EditorAreaProps> = {}) {
  const props: EditorAreaProps = {
    multi: false,
    showWeb: true,
    multiRatio: 0.42,
    onMultiRatioChange: vi.fn(),
    web: <div>isi web</div>,
    ...patch,
  };
  render(<EditorArea {...props} />);
  return props;
}

test('Tunggal (multi=false): deviceTable tidak dirender sama sekali, dan tanpa toolbar sendiri (pindah ke WorkbenchFrame, fix item 5)', () => {
  setup({
    multi: false,
    deviceTable: <div data-testid="tabel-perangkat">tabel</div>,
    web: <div>web</div>,
  });
  expect(screen.queryByTestId('tabel-perangkat')).not.toBeInTheDocument();
  expect(screen.getByText('web')).toBeInTheDocument();
  expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
});

test('Multi + showWeb=true: deviceTable dan web berdampingan lewat pembatas yang dapat diseret (Task 6)', () => {
  setup({
    multi: true,
    showWeb: true,
    deviceTable: <div data-testid="tabel-perangkat">tabel</div>,
    web: <div data-testid="web-pane">web</div>,
  });
  expect(screen.getByTestId('tabel-perangkat')).toBeInTheDocument();
  expect(screen.getByTestId('web-pane')).toBeInTheDocument();
  expect(screen.getByRole('separator', { name: 'Ubah lebar tabel perangkat' })).toBeInTheDocument();
});

test('Multi + showWeb=false (fix item 4): tabel mengisi 100% lebar editor, TANPA kotak placeholder untuk web dan tanpa pembatas', () => {
  setup({
    multi: true,
    showWeb: false,
    deviceTable: <div data-testid="tabel-perangkat">tabel</div>,
    web: <div data-testid="web-pane">web seharusnya tidak dirender</div>,
  });
  expect(screen.getByTestId('tabel-perangkat')).toBeInTheDocument();
  // Tanpa placeholder/kotak web sama sekali (bukan hanya disembunyikan via kelas): §5.9 pelanggaran lama.
  expect(screen.queryByTestId('web-pane')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('separator', { name: 'Ubah lebar tabel perangkat' }),
  ).not.toBeInTheDocument();
  const full = document.querySelector('[data-slot="workbench-editor-table-full"]');
  expect(full).not.toBeNull();
  expect(within(full as HTMLElement).getByTestId('tabel-perangkat')).toBeInTheDocument();
});

test('selected ditampilkan di atas web (Multi) bila diberikan', () => {
  setup({
    multi: true,
    showWeb: true,
    selected: <div data-testid="ringkasan-pilihan">1 dipilih</div>,
    deviceTable: <div>tabel</div>,
    web: <div>web</div>,
  });
  expect(screen.getByTestId('ringkasan-pilihan')).toBeInTheDocument();
});
