import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { HeaderSlot, HeaderSlotProvider, HeaderSlotTarget } from './header-slot';

test('HeaderSlot tanpa HeaderSlotTarget tidak merender apa pun dan tidak melempar', () => {
  render(
    <HeaderSlotProvider>
      <HeaderSlot>
        <span>isi slot</span>
      </HeaderSlot>
    </HeaderSlotProvider>,
  );
  expect(screen.queryByText('isi slot')).not.toBeInTheDocument();
});

test('HeaderSlot di luar HeaderSlotProvider juga aman (tidak merender apa pun)', () => {
  render(
    <HeaderSlot>
      <span>isi slot</span>
    </HeaderSlot>,
  );
  expect(screen.queryByText('isi slot')).not.toBeInTheDocument();
});

test('isi HeaderSlot muncul di dalam target header', () => {
  const { container } = render(
    <HeaderSlotProvider>
      <header>
        <HeaderSlotTarget />
      </header>
      <HeaderSlot>
        <span>isi slot</span>
      </HeaderSlot>
    </HeaderSlotProvider>,
  );
  const target = container.querySelector('[data-slot="header-slot"]') as HTMLElement;
  expect(target).not.toBeNull();
  expect(target).toHaveClass('contents');
  expect(target).toContainElement(screen.getByText('isi slot'));
});

test('target menerima className tambahan', () => {
  const { container } = render(
    <HeaderSlotProvider>
      <HeaderSlotTarget className="gap-1" />
    </HeaderSlotProvider>,
  );
  expect(container.querySelector('[data-slot="header-slot"]')).toHaveClass('contents', 'gap-1');
});

test('isi hilang setelah HeaderSlot di-unmount', () => {
  const { rerender } = render(
    <HeaderSlotProvider>
      <HeaderSlotTarget />
      <HeaderSlot>
        <span>isi slot</span>
      </HeaderSlot>
    </HeaderSlotProvider>,
  );
  expect(screen.getByText('isi slot')).toBeInTheDocument();
  rerender(
    <HeaderSlotProvider>
      <HeaderSlotTarget />
    </HeaderSlotProvider>,
  );
  expect(screen.queryByText('isi slot')).not.toBeInTheDocument();
});
