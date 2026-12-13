import type { ClIssue } from '@shared/countrylock-bundle';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { IssueBadge } from './issue-badge';

const ISSUES: ClIssue[] = [
  { severity: 'warning', code: 'A', path: 'a.rsc', message: 'Perlu dicek' },
  { severity: 'error', code: 'B', path: 'a.rsc', message: 'Rujukan rusak' },
];

const badge = () => screen.getByRole('button', { name: '2 peringatan untuk a.rsc (1 kesalahan)' });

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

  test('nama aksesibel menyebut jumlah kesalahan hanya bila ada', () => {
    render(<IssueBadge path="a.rsc" issues={ISSUES.slice(0, 1)} />);
    expect(screen.getByRole('button').getAttribute('aria-label')).toBe('1 peringatan untuk a.rsc');
  });

  test('temuan kembar tampil dua kali tanpa key ganda', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const twin = ISSUES[0] as ClIssue;
    render(<IssueBadge path="a.rsc" issues={[twin, { ...twin }]} />);
    await userEvent.tab();
    const tip = await screen.findByRole('tooltip');
    expect(within(tip).getAllByRole('listitem')).toHaveLength(2);
    expect(logged.mock.calls.flat().join(' ')).not.toContain('same key');
    logged.mockRestore();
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
