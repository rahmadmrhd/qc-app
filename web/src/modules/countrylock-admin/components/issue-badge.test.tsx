import type { ClIssue } from '@shared/countrylock-bundle';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import { IssueBadge } from './issue-badge';

const ISSUES: ClIssue[] = [
  { severity: 'warning', code: 'A', path: 'a.rsc', message: 'Perlu dicek' },
  { severity: 'error', code: 'B', path: 'a.rsc', message: 'Rujukan rusak' },
];

const badge = () => screen.getByRole('button', { name: '2 peringatan untuk a.rsc' });

describe('IssueBadge', () => {
  test('fokus keyboard menampilkan daftar: kesalahan lebih dulu dan dibedakan', async () => {
    render(<IssueBadge path="a.rsc" issues={ISSUES} />);
    expect(badge().textContent).toBe('2 peringatan');
    expect(screen.queryByRole('tooltip')).toBeNull();
    await userEvent.tab();
    const tip = await screen.findByRole('tooltip');
    expect(
      within(tip)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Kesalahan: Rujukan rusak', 'Peringatan: Perlu dicek']);
  });

  test('klik membuka lalu klik lagi menutup', async () => {
    render(<IssueBadge path="a.rsc" issues={ISSUES} />);
    await userEvent.click(badge());
    expect(await screen.findByRole('tooltip')).toBeTruthy();
    await userEvent.click(badge());
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  });

  test('ketukan (tanpa hover) juga membuka dan menutup', async () => {
    const user = userEvent.setup();
    render(<IssueBadge path="a.rsc" issues={ISSUES} />);
    await user.pointer({ keys: '[TouchA]', target: badge() });
    expect(await screen.findByRole('tooltip')).toBeTruthy();
    await user.pointer({ keys: '[TouchA]', target: badge() });
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  });

  test('merah bila ada kesalahan, kuning bila hanya peringatan; tanpa temuan tak ada apa pun', () => {
    const { rerender, container } = render(<IssueBadge path="a.rsc" issues={ISSUES} />);
    const inner = () => container.querySelector('[data-slot="badge"]');
    expect(inner()?.getAttribute('data-color')).toBe('destructive');
    expect(badge().getAttribute('title')).toBeNull();
    rerender(<IssueBadge path="a.rsc" issues={ISSUES.slice(0, 1)} />);
    expect(inner()?.getAttribute('data-color')).toBe('warning');
    rerender(<IssueBadge path="a.rsc" issues={[]} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
