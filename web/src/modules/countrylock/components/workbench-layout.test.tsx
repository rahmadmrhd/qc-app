import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import { WorkbenchLayout } from './workbench-layout';

function setup() {
  const view = render(
    <WorkbenchLayout controls={<p>isi kontrol</p>} monitoring={<p>isi pemantauan</p>} />,
  );
  const root = view.container.querySelector('[data-slot="workbench"]') as HTMLElement;
  return { root };
}

test('kolom kontrol mendahului pemantauan di DOM (urutan satu kolom)', () => {
  const { root } = setup();
  const controls = root.querySelector('[data-slot="workbench-controls"]') as HTMLElement;
  const monitoring = root.querySelector('[data-slot="workbench-monitoring"]') as HTMLElement;
  expect(controls).not.toBeNull();
  expect(monitoring).not.toBeNull();
  expect(controls).toHaveTextContent('isi kontrol');
  expect(monitoring).toHaveTextContent('isi pemantauan');
  expect(controls.compareDocumentPosition(monitoring)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test('pembungkus memakai container query ws dan grid dua kolom 5fr:6fr mulai 80rem', () => {
  const { root } = setup();
  expect(root.className).toContain('@container/ws');
  const grid = root.querySelector('[data-slot="workbench-grid"]') as HTMLElement;
  expect(grid.className).toContain('@min-[80rem]/ws:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]');
  expect(grid.className).toContain('gap-4');
  // Satu kolom di bawah 80rem: tidak ada kolom tetap tanpa syarat.
  expect(grid.className.split(/\s+/)).not.toContain('grid-cols-[minmax(0,5fr)_minmax(0,6fr)]');
});

test('kolom kanan sticky hanya pada lebar dua kolom; kolom kiri tidak sticky', () => {
  const { root } = setup();
  const controls = root.querySelector('[data-slot="workbench-controls"]') as HTMLElement;
  const monitoring = root.querySelector('[data-slot="workbench-monitoring"]') as HTMLElement;
  const rightClasses = monitoring.className.split(/\s+/);
  expect(rightClasses).not.toContain('sticky');
  expect(rightClasses).toContain('@min-[80rem]/ws:sticky');
  expect(monitoring.className).toContain('@min-[80rem]/ws:top-[var(--headroom-offset,0px)]');
  expect(monitoring.className).toContain(
    '@min-[80rem]/ws:h-[calc(100dvh-var(--headroom-offset,0px)-2*var(--main-pad,1rem))]',
  );
  expect(rightClasses).toContain('min-h-0');
  expect(controls.className).not.toContain('sticky');
});
