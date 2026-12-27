import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import { ImageViewer, type ViewerItem } from './image-viewer';
import { angleDelta, snapRotation, swipeStep } from './rotation';

const ITEMS: ViewerItem[] = [
  { key: 'a', title: 'Satu', src: '/a.png' },
  { key: 'b', title: 'Dua', src: '/b.png', rotation: 90, overlay: <span>penanda</span> },
];

function Harness() {
  const [key, setKey] = useState<string | null>('a');
  return (
    <ImageViewer items={ITEMS} activeKey={key} onActiveKeyChange={setKey} viewportTestId="vp" />
  );
}

const swipe = (dx: number, end: 'up' | 'cancel' = 'up') => {
  const viewport = screen.getByTestId('vp');
  const at = (clientX: number) => ({ pointerId: 1, clientX, clientY: 0, pointerType: 'touch' });
  fireEvent.pointerDown(viewport, at(200));
  (end === 'up' ? fireEvent.pointerUp : fireEvent.pointerCancel)(viewport, at(200 + dx));
};

test('sudut dua jari dibungkus di ±180° dan dibulatkan ke 90°; geser harus jelas mendatar', () => {
  expect(angleDelta(170, -170)).toBe(20);
  expect(angleDelta(-170, 170)).toBe(-20);
  expect([snapRotation(30), snapRotation(45), snapRotation(-100), snapRotation(150)]).toEqual([
    0, 90, -90, 180,
  ]);
  expect([swipeStep(-80, 10), swipeStep(80, 10), swipeStep(30, 0), swipeStep(80, 70)]).toEqual([
    1, -1, 0, 0,
  ]);
});

test('geser hanya pada zoom pas, cancel tidak berpindah, ganti gambar mereset zoom dan putaran', async () => {
  render(<Harness />);
  swipe(-100, 'cancel');
  expect(screen.getByRole('dialog', { name: 'Satu' })).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Perbesar zoom' }));
  swipe(-100);
  expect(screen.getByRole('dialog', { name: 'Satu' })).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Pas lebar' }));
  await userEvent.click(screen.getByRole('button', { name: 'Putar kanan' }));
  expect(document.querySelector('[data-turn]')).toHaveAttribute('data-turn', '90');
  swipe(-100);
  expect(screen.getByRole('dialog', { name: 'Dua' })).toBeInTheDocument();
  const frame = screen.getByRole('img').parentElement as HTMLElement;
  expect(frame).toHaveAttribute('data-turn', '0');
  expect(frame).toHaveAttribute('data-rotation', '90');
  expect(frame).toContainElement(screen.getByText('penanda'));
  expect(screen.getByText('100%')).toBeInTheDocument();
});

test('papan ketik: panah menggeser, +/- zoom, Esc menutup; unduh menunjuk berkas asli', async () => {
  render(<Harness />);
  expect(screen.getByRole('link', { name: 'Unduh' })).toHaveAttribute('href', '/a.png');
  await userEvent.keyboard('+');
  expect(screen.getByText('125%')).toBeInTheDocument();
  await userEvent.keyboard('{ArrowRight}');
  expect(screen.getByText('2 / 2')).toBeInTheDocument();
  await userEvent.keyboard('{ArrowLeft}-');
  expect(screen.getByText('75%')).toBeInTheDocument();
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('ketukan biasa pada zoom pas tidak mengganti gambar', () => {
  const change = vi.fn();
  render(
    <ImageViewer items={ITEMS} activeKey="a" onActiveKeyChange={change} viewportTestId="vp" />,
  );
  swipe(0);
  expect(change).not.toHaveBeenCalled();
});
