import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BarcodeEngine } from '../lib/barcode-engine';
import { resetScanAudio, type ScanFeedback } from '../lib/scan-feedback';
import { CameraScanDialog } from './camera-scan-dialog';

vi.mock('sonner', () => ({ toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn() } }));

// Dialog kamera untuk item pair: tabel tetap tiga kolom, sel Serial Number memuat dua field (SN 1 dan SN 2).

function fakeStream() {
  const track = {
    stop: vi.fn(),
    getCapabilities: () => ({}),
    getSettings: () => ({ deviceId: 'cam-1' }),
    applyConstraints: vi.fn(async () => undefined),
  };
  return {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', {
    get: () => 4,
    configurable: true,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'mediaDevices');
  Reflect.deleteProperty(HTMLMediaElement.prototype, 'readyState');
  resetScanAudio();
});

function setup(options: { mode?: 'pairwise' | 'columns'; isKnown?: (s: string) => boolean } = {}) {
  Object.defineProperty(navigator, 'mediaDevices', {
    value: {
      getUserMedia: vi.fn(async () => fakeStream()),
      enumerateDevices: vi.fn(async () => []),
    },
    configurable: true,
  });
  const state = { current: [] as string[] };
  const engine: BarcodeEngine = {
    kind: 'native',
    detect: vi.fn(async () => [...state.current]),
    detectCodes: vi.fn(async () => state.current.map((text) => ({ text, box: null }))),
  };
  const onScan = vi.fn((_text: string): ScanFeedback => 'added');
  const onModeChange = vi.fn();
  const onSaved = vi.fn();
  const view = render(
    <CameraScanDialog
      open
      onOpenChange={vi.fn()}
      onScan={onScan}
      onSaved={onSaved}
      isKnown={options.isKnown}
      pair={{ mode: options.mode ?? 'pairwise', onModeChange, itemLabel: 'Pair Bridge XG' }}
      createEngine={async () => engine}
      now={() => 5_000_000}
    />,
  );
  return { ...view, state, onScan, onSaved, onModeChange };
}

const sn = (slot: 1 | 2, row: number) =>
  screen.getByRole('textbox', { name: `SN ${slot} baris ${row}` }) as HTMLInputElement;
const save = (name: RegExp | string = /^Simpan/) => screen.getByRole('button', { name });

async function scan(ctx: ReturnType<typeof setup>, text: string, ready: () => void) {
  ctx.state.current = [text];
  await waitFor(ready);
  ctx.state.current = [];
}

test('tabel tetap tiga kolom; sel Serial Number memuat dua field dan slot aktif disorot', async () => {
  const ctx = setup();
  expect(screen.getByRole('columnheader', { name: 'No' })).toBeInTheDocument();
  expect(screen.getByRole('columnheader', { name: 'Serial Number' })).toBeInTheDocument();
  expect(screen.getByRole('columnheader', { name: 'Action' })).toBeInTheDocument();
  expect(screen.getAllByRole('columnheader')).toHaveLength(3);
  expect(screen.getByText('Item: Pair Bridge XG')).toBeInTheDocument();
  expect(screen.getByText('Berikutnya: baris baru, SN 1')).toBeInTheDocument();

  await scan(ctx, 'AAA1', () => expect(sn(1, 1)).toHaveValue('AAA1'));
  expect(sn(2, 1)).toHaveValue('');
  expect(sn(2, 1)).toHaveAttribute('placeholder', 'menunggu scan');
  expect(sn(2, 1).className).toContain('ring-2');
  expect(sn(1, 1).className).not.toContain('ring-2');
  expect(screen.getByText('Pasangan belum lengkap.')).toBeInTheDocument();
  expect(screen.getByText('Berikutnya: baris 1, SN 2')).toBeInTheDocument();
  expect(save()).toBeDisabled();
  expect(save()).toHaveTextContent('Simpan (1)');
});

test('berpasangan: scan kedua mengisi SN 2 baris yang sama; Simpan menghitung unit dan mengirim satu teks', async () => {
  const ctx = setup();
  await scan(ctx, 'AAA1', () => expect(sn(1, 1)).toHaveValue('AAA1'));
  await scan(ctx, 'AAA2', () => expect(sn(2, 1)).toHaveValue('AAA2'));
  await scan(ctx, 'BBB1', () => expect(sn(1, 2)).toHaveValue('BBB1'));
  await scan(ctx, 'BBB2', () => expect(sn(2, 2)).toHaveValue('BBB2'));
  expect(save()).toHaveTextContent('Simpan (2)');
  expect(save()).toBeEnabled();
  await userEvent.click(save());
  expect(ctx.onScan).toHaveBeenCalledTimes(1);
  expect(ctx.onScan).toHaveBeenCalledWith('AAA1\tAAA2\nBBB1\tBBB2');
  expect(ctx.onSaved).not.toHaveBeenCalled();
});

test('serial yang sudah ada di tabel (slot mana pun) atau di draft ditolak', async () => {
  const ctx = setup({ isKnown: (serial) => serial === 'OLD1' });
  await scan(ctx, 'AAA1', () => expect(sn(1, 1)).toHaveValue('AAA1'));
  ctx.state.current = ['OLD1'];
  await waitFor(() => expect(screen.getByText(/Sudah ada/)).toBeInTheDocument());
  expect(sn(2, 1)).toHaveValue('');
});

test('per kolom: scan mengisi SN 1 dulu; "Mulai kolom SN 2" lalu mengisi SN 2 dari baris pertama', async () => {
  const ctx = setup({ mode: 'columns' });
  await scan(ctx, 'AAA1', () => expect(sn(1, 1)).toHaveValue('AAA1'));
  await scan(ctx, 'BBB1', () => expect(sn(1, 2)).toHaveValue('BBB1'));
  expect(sn(2, 1)).toHaveValue('');
  expect(save()).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Mulai kolom SN 2' }));
  expect(screen.getByText('Berikutnya: baris 1, SN 2')).toBeInTheDocument();
  await scan(ctx, 'AAA2', () => expect(sn(2, 1)).toHaveValue('AAA2'));
  await scan(ctx, 'BBB2', () => expect(sn(2, 2)).toHaveValue('BBB2'));
  expect(screen.getByText('Semua SN 2 sudah terisi')).toBeInTheDocument();
  await userEvent.click(save());
  expect(ctx.onScan).toHaveBeenCalledWith('AAA1\tAAA2\nBBB1\tBBB2');
});

test('mengganti cara scan memberi tahu halaman dan mengatur ulang fase kolom', async () => {
  const ctx = setup();
  await userEvent.click(screen.getByRole('button', { name: 'Per kolom' }));
  expect(ctx.onModeChange).toHaveBeenCalledWith('columns');
  expect(screen.getByRole('button', { name: 'Per kolom' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Mulai kolom SN 2' })).toBeDisabled();
});

test('slot diedit lewat field: SN 2 yang sama dengan SN 1 ditolak dan Simpan menunggu pasangan lengkap', async () => {
  const ctx = setup();
  await scan(ctx, 'AAA1', () => expect(sn(1, 1)).toHaveValue('AAA1'));
  await userEvent.type(sn(2, 1), 'AAA1');
  await userEvent.tab();
  expect(screen.getByText('Kedua serial dalam satu unit tidak boleh sama')).toBeInTheDocument();
  expect(sn(2, 1)).toHaveValue('');
  await userEvent.type(sn(2, 1), 'ccc9');
  await userEvent.tab();
  expect(sn(2, 1)).toHaveValue('CCC9');
  expect(save()).toBeEnabled();
});
