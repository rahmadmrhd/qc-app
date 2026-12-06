import { render, screen, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { createFakeNetworkStatus, createFakeRouterStatus } from '../fake-bridge';
import type { UseNetwork } from '../use-network';
import type { UseRouter } from '../use-router';
import { ConnectionCard } from './connection-card';

function network(patch: Partial<UseNetwork> = {}): UseNetwork {
  return {
    supported: true,
    status: createFakeNetworkStatus(),
    applyResult: null,
    check: vi.fn(async () => undefined),
    apply: vi.fn(async () => undefined),
    setAdapter: vi.fn(async () => undefined),
    bypass: vi.fn(),
    ...patch,
  };
}

function router(patch: Partial<UseRouter> = {}): UseRouter {
  return {
    supported: true,
    status: createFakeRouterStatus(),
    check: vi.fn(async () => undefined),
    ...patch,
  };
}

describe('ConnectionCard', () => {
  test('satu kartu "Koneksi" memuat dua bagian: Jaringan komputer lalu Router jump', () => {
    render(<ConnectionCard network={network()} router={router()} />);
    expect(screen.getAllByText('Koneksi')).toHaveLength(1);
    const sections = screen.getAllByRole('region');
    expect(sections.map((section) => section.getAttribute('aria-label'))).toEqual([
      'Jaringan komputer',
      'Router jump',
    ]);
  });

  test('keadaan sehat: kedua bagian ringkas, tanpa kotak peringatan', () => {
    render(<ConnectionCard network={network()} router={router()} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    for (const name of ['Jaringan komputer', 'Router jump']) {
      const section = screen.getByRole('region', { name });
      expect(within(section).getByRole('button')).toBeInTheDocument();
    }
  });

  test('router bermasalah: bagian itu melebar dengan kotak peringatan, jaringan tetap ringkas', () => {
    render(
      <ConnectionCard
        network={network()}
        router={router({
          status: {
            ...createFakeRouterStatus(),
            verdict: { kind: 'rest-off', message: 'Layanan REST tidak menjawab.' },
            router: null,
          },
        })}
      />,
    );
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent('Layanan REST tidak menjawab.');
    expect(within(screen.getByRole('region', { name: 'Router jump' })).getByRole('alert')).toBe(
      alerts[0],
    );
  });

  test('jembatan lama tanpa router: hanya bagian Jaringan komputer', () => {
    render(<ConnectionCard network={network()} router={router({ supported: false })} />);
    expect(screen.getByRole('region', { name: 'Jaringan komputer' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Router jump' })).not.toBeInTheDocument();
  });

  test('tak ada yang didukung atau belum ada bundel: kartu tidak tampil', () => {
    const { container, rerender } = render(
      <ConnectionCard
        network={network({ supported: false })}
        router={router({ supported: false })}
      />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(
      <ConnectionCard
        network={network({
          status: {
            ...createFakeNetworkStatus(),
            verdict: { ...createFakeNetworkStatus().verdict, kind: 'no-bundle' },
          },
        })}
        router={router({
          status: {
            ...createFakeRouterStatus(),
            verdict: { kind: 'no-bundle', message: '' },
          },
        })}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
