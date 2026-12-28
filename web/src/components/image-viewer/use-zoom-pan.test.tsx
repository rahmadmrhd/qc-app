import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { useZoomPan } from './use-zoom-pan';

function Harness({
  onCanvasClick,
  doubleClickZoom = false,
}: {
  onCanvasClick?: () => void;
  doubleClickZoom?: boolean;
}) {
  const zp = useZoomPan({ aspectRatio: 1, doubleClickZoom });
  return (
    <div>
      <span data-testid="zoom">{Math.round(zp.zoom * 100)}%</span>
      <div
        ref={zp.viewportRef}
        data-testid="viewport"
        style={{ overflow: 'auto', width: '416px', height: '416px' }}
        {...zp.viewportProps}
      >
        <div ref={zp.contentRef} data-testid="content" style={zp.contentStyle}>
          <button type="button" onClick={onCanvasClick}>
            kanvas
          </button>
        </div>
      </div>
    </div>
  );
}

test('zoom dengan Ctrl + roda mouse mempertahankan titik di bawah kursor', () => {
  render(<Harness />);
  const viewport = screen.getByTestId('viewport');
  const content = screen.getByTestId('content');

  Object.defineProperty(viewport, 'clientWidth', { value: 416, configurable: true });
  Object.defineProperty(viewport, 'clientHeight', { value: 416, configurable: true });
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 416,
    bottom: 416,
    width: 416,
    height: 416,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });

  // Lebar konten mengikuti `style.width` (100% -> 125%: 400 -> 500 di test ini).
  vi.spyOn(content, 'getBoundingClientRect').mockImplementation(() => {
    const pct = Number.parseFloat(content.style.width) || 100;
    const width = (400 * pct) / 100;
    return {
      left: 0,
      top: 0,
      right: width,
      bottom: width,
      width,
      height: width,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    };
  });

  // Kursor di (300, 100) => fraksi (0.75, 0.25) pada konten 400x400.
  // Setelah konten menjadi 500x500: scroll = 0.75*500 - 300 = 75, dan 0.25*500 - 100 = 25.
  fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -100, clientX: 300, clientY: 100 });
  expect(screen.getByTestId('zoom')).toHaveTextContent('125%');
  expect(viewport.scrollLeft).toBe(75);
  expect(viewport.scrollTop).toBe(25);
});

test('geser/drag menggeser viewport dan menahan klik; ketukan singkat tetap meneruskan klik', () => {
  const onCanvasClick = vi.fn();
  render(<Harness onCanvasClick={onCanvasClick} />);
  const viewport = screen.getByTestId('viewport');
  const kanvas = screen.getByRole('button', { name: 'kanvas' });

  viewport.scrollLeft = 100;
  viewport.scrollTop = 80;

  // Geser > 5 px: menggeser scroll dan menahan click
  fireEvent.pointerDown(viewport, {
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    clientX: 200,
    clientY: 200,
  });
  fireEvent.pointerMove(viewport, {
    pointerId: 1,
    pointerType: 'mouse',
    clientX: 150,
    clientY: 160,
  });
  fireEvent.pointerUp(viewport, { pointerId: 1, pointerType: 'mouse', clientX: 150, clientY: 160 });
  fireEvent.click(kanvas);

  expect(viewport.scrollLeft).toBe(150);
  expect(viewport.scrollTop).toBe(120);
  expect(onCanvasClick).not.toHaveBeenCalled();

  // Ketukan singkat (tanpa geser): klik tetap berjalan
  fireEvent.pointerDown(viewport, {
    pointerId: 2,
    pointerType: 'mouse',
    button: 0,
    clientX: 100,
    clientY: 100,
  });
  fireEvent.pointerUp(viewport, { pointerId: 2, pointerType: 'mouse', clientX: 100, clientY: 100 });
  fireEvent.click(kanvas);

  expect(onCanvasClick).toHaveBeenCalledTimes(1);
});

test('double click memperbesar ke 200% dan double click lagi mengembalikan ke 100%', () => {
  render(<Harness doubleClickZoom />);
  const viewport = screen.getByTestId('viewport');
  expect(screen.getByTestId('zoom')).toHaveTextContent('100%');

  fireEvent.doubleClick(viewport, { clientX: 200, clientY: 200 });
  expect(screen.getByTestId('zoom')).toHaveTextContent('200%');

  fireEvent.doubleClick(viewport, { clientX: 200, clientY: 200 });
  expect(screen.getByTestId('zoom')).toHaveTextContent('100%');
});

test('double tap sentuh (mobile) memperbesar ke 200% dan menahan click kedua', () => {
  const onCanvasClick = vi.fn();
  render(<Harness doubleClickZoom onCanvasClick={onCanvasClick} />);
  const viewport = screen.getByTestId('viewport');
  const kanvas = screen.getByRole('button', { name: 'kanvas' });

  fireEvent.pointerDown(viewport, {
    pointerId: 1,
    pointerType: 'touch',
    clientX: 180,
    clientY: 180,
  });
  fireEvent.pointerUp(viewport, { pointerId: 1, pointerType: 'touch', clientX: 180, clientY: 180 });
  fireEvent.click(kanvas);

  fireEvent.pointerDown(viewport, {
    pointerId: 2,
    pointerType: 'touch',
    clientX: 185,
    clientY: 182,
  });
  fireEvent.pointerUp(viewport, { pointerId: 2, pointerType: 'touch', clientX: 185, clientY: 182 });
  fireEvent.click(kanvas);

  expect(screen.getByTestId('zoom')).toHaveTextContent('200%');
  expect(onCanvasClick).toHaveBeenCalledTimes(1);
});

test('cubit dua jari memperbesar foto, menahan zoom halaman, dan tidak menambah penanda', () => {
  const onCanvasClick = vi.fn();
  render(<Harness onCanvasClick={onCanvasClick} />);
  const viewport = screen.getByTestId('viewport');
  const fingers = (gap: number) => ({
    touches: [
      { clientX: 200 - gap / 2, clientY: 200 },
      { clientX: 200 + gap / 2, clientY: 200 },
    ],
  });

  // `fireEvent` mengembalikan false bila `preventDefault` dipanggil (zoom halaman ditahan).
  expect(fireEvent.touchStart(viewport, fingers(100))).toBe(false);
  expect(fireEvent.touchMove(viewport, fingers(200))).toBe(false);
  expect(screen.getByTestId('zoom')).toHaveTextContent('200%');
  fireEvent.touchMove(viewport, fingers(50));
  expect(screen.getByTestId('zoom')).toHaveTextContent('50%');
  fireEvent.touchEnd(viewport, { touches: [] });
  fireEvent.click(screen.getByRole('button', { name: 'kanvas' }));
  expect(onCanvasClick).not.toHaveBeenCalled();

  // Satu jari tetap milik geser/gulir bawaan.
  expect(fireEvent.touchStart(viewport, { touches: [{ clientX: 10, clientY: 10 }] })).toBe(true);
});
