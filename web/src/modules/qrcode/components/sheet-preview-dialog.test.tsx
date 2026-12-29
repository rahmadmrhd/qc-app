import { DEFAULT_QR_LAYOUT } from '@shared/qrcode';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { SheetPreviewDialog } from './sheet-preview-dialog';

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

const design = {
  title: 'Panduan',
  subtitle: 'Sub',
  footer: 'foot',
  link: 'https://contoh.com/a',
  layout: DEFAULT_QR_LAYOUT,
};

function open() {
  render(<SheetPreviewDialog open onOpenChange={vi.fn()} design={design} logoUrl={null} />);
}

test('zoom: mulai 100% (pas lebar); perbesar/perkecil bertahap dan ukuran kanvas mengikuti', async () => {
  open();
  const zoomed = screen.getByTestId('sheet-viewport').firstElementChild as HTMLElement;
  expect(screen.getByText('100%')).toBeInTheDocument();
  expect(zoomed).toHaveStyle({ width: '100%' });
  await userEvent.click(screen.getByRole('button', { name: 'Perbesar zoom' }));
  expect(screen.getByText('125%')).toBeInTheDocument();
  expect(zoomed).toHaveStyle({ width: '125%' });
  await userEvent.click(screen.getByRole('button', { name: 'Perkecil zoom' }));
  await userEvent.click(screen.getByRole('button', { name: 'Perkecil zoom' }));
  expect(screen.getByText('75%')).toBeInTheDocument();
});

test('zoom dibatasi 50%–400%: tombol dinonaktifkan di batas; Pas lebar mengembalikan 100%', async () => {
  open();
  const zoomIn = screen.getByRole('button', { name: 'Perbesar zoom' });
  const zoomOut = screen.getByRole('button', { name: 'Perkecil zoom' });
  for (let i = 0; i < 10; i++) if (!zoomIn.hasAttribute('disabled')) await userEvent.click(zoomIn);
  expect(screen.getByText('400%')).toBeInTheDocument();
  expect(zoomIn).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Pas lebar' }));
  expect(screen.getByText('100%')).toBeInTheDocument();
  for (let i = 0; i < 10; i++)
    if (!zoomOut.hasAttribute('disabled')) await userEvent.click(zoomOut);
  expect(screen.getByText('50%')).toBeInTheDocument();
  expect(zoomOut).toBeDisabled();
});

test('Ctrl + roda mouse (juga pinch di trackpad) memperbesar dan memperkecil; roda biasa hanya menggulir', () => {
  open();
  const viewport = screen.getByTestId('sheet-viewport');
  fireEvent.wheel(viewport, { deltaY: -100 });
  expect(screen.getByText('100%')).toBeInTheDocument();
  fireEvent.wheel(viewport, { deltaY: -100, ctrlKey: true });
  expect(screen.getByText('125%')).toBeInTheDocument();
  fireEvent.wheel(viewport, { deltaY: 100, ctrlKey: true });
  expect(screen.getByText('100%')).toBeInTheDocument();
});

test('kontrol zoom tetap tampil walau pratinjau gagal dibuat (canvas tak tersedia)', async () => {
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Pratinjau gagal dibuat');
  expect(screen.getByRole('button', { name: 'Perbesar zoom' })).toBeInTheDocument();
});

test('unduh pratinjau lembar: gambar pratinjau apa adanya, bernama "pratinjau-lembar.png"', async () => {
  const context = new Proxy(
    { measureText: () => ({ width: 1 }) },
    { get: (target, key) => (key in target ? target[key as 'measureText'] : () => undefined) },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA');
  open();
  const unduh = await screen.findByRole('link', { name: 'Unduh' });
  expect(unduh).toHaveAttribute('download', 'pratinjau-lembar.png');
  expect(unduh).toHaveAttribute('href', 'data:image/png;base64,AA');
});
