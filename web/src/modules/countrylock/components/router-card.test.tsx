import type { RouterStatus } from '@countrylock/bridge-contract';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { createFakeRouterStatus } from '../fake-bridge';
import type { UseRouter } from '../use-router';
import { RouterCard } from './router-card';

type Kind = RouterStatus['verdict']['kind'];

const statusOf = (kind: Kind, patch: Partial<RouterStatus> = {}): RouterStatus =>
  createFakeRouterStatus({
    verdict: { kind, message: `Pesan ${kind}` },
    router: null,
    ...patch,
  });

function router(status: RouterStatus | null, patch: Partial<UseRouter> = {}): UseRouter {
  return { supported: true, status, check: vi.fn(async () => undefined), ...patch };
}

describe('RouterCard: kapan tampil', () => {
  test('tidak tampil bila jembatan tak mendukung, status belum ada, atau tak ada bundel', () => {
    const { container, rerender } = render(
      <RouterCard router={router(createFakeRouterStatus(), { supported: false })} />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(<RouterCard router={router(null)} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<RouterCard router={router(statusOf('no-bundle'))} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('RouterCard: verdict', () => {
  const kinds: Kind[] = [
    'waiting-network',
    'checking',
    'searching',
    'found-elsewhere',
    'rest-off',
    'not-found',
    'auth-failed',
    'not-v7',
    'bad-response',
    'device-restricted',
    'unavailable',
  ];
  for (const kind of kinds) {
    test(`${kind}: pesan dari penilai tampil sebagai teks`, () => {
      render(<RouterCard router={router(statusOf(kind))} />);
      expect(screen.getByText(`Pesan ${kind}`)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Periksa lagi router' })).toBeEnabled();
      // kartu informasi: tanpa tombol yang mengubah router
      expect(screen.getAllByRole('button')).toHaveLength(1);
    });
  }

  // Sejak 2026-12-10 (laporan uji perangkat nyata): kartu Router hanya dipakai di dalam Popover bilah status
  // berlebar tetap; mode "ringkas" satu baris (judul + rincian digabung + tombol sejajar) tak pernah cukup lebar
  // di sana dan membuat teks bertumpuk, jadi dibuang — SELALU bentuk lengkap (kotak pesan + `<dl>` rincian terpisah).
  test('ok: pesan dalam kotak status, versi/board/identitas/penanda tampil terpisah', () => {
    render(<RouterCard router={router(createFakeRouterStatus())} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Router terhubung');
    expect(screen.getByText('7.22.2 (stable)')).toBeInTheDocument();
    expect(screen.getByText('RB850Gx2')).toBeInTheDocument();
    expect(screen.getByText('Country Lock - 03')).toBeInTheDocument();
    expect(screen.getByText('belum ada (router baru)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Periksa lagi router' })).toBeInTheDocument();
  });

  test('perhatian (bukan sehat): pesan dalam kotak peringatan', () => {
    render(
      <RouterCard
        router={router({
          ...createFakeRouterStatus(),
          verdict: { kind: 'auth-failed', message: 'Kredensial router ditolak.' },
          router: null,
        })}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Kredensial router ditolak.');
  });

  test('label penanda untuk empat keadaan', () => {
    const labels = {
      none: 'belum ada (router baru)',
      unreadable: 'tidak terbaca',
      'out-of-sync': 'tidak sama dengan bundel ini',
      'in-sync': 'sama dengan bundel ini',
    } as const;
    for (const [marker, label] of Object.entries(labels)) {
      const base = createFakeRouterStatus();
      const { unmount } = render(
        <RouterCard
          router={router({
            ...base,
            router: {
              ...(base.router as NonNullable<RouterStatus['router']>),
              marker: marker as keyof typeof labels,
            },
          })}
        />,
      );
      expect(screen.getByText(label)).toBeInTheDocument();
      unmount();
    }
  });

  test('flagged dan device-mode tak terbaca dilaporkan dengan teks', () => {
    const base = createFakeRouterStatus();
    const info = base.router as NonNullable<RouterStatus['router']>;
    render(
      <RouterCard
        router={router({
          ...base,
          router: { ...info, flagged: true, deviceModeKnown: false },
        })}
      />,
    );
    expect(screen.getByText(/bertanda "flagged"/)).toBeInTheDocument();
    expect(screen.getByText(/Device-mode router tidak terbaca/)).toBeInTheDocument();
  });

  test('bridge yang semua DHCP Server-nya nonaktif diperingatkan', () => {
    const base = createFakeRouterStatus();
    const info = base.router as NonNullable<RouterStatus['router']>;
    render(
      <RouterCard
        router={router({ ...base, router: { ...info, idleDhcpBridges: ['BridgeAll'] } })}
      />,
    );
    expect(screen.getByText(/Semua DHCP Server di BridgeAll nonaktif/)).toBeInTheDocument();
  });

  test('peringatan DHCP nonaktif juga tampil saat device-mode terbatas', () => {
    const base = createFakeRouterStatus();
    const info = base.router as NonNullable<RouterStatus['router']>;
    render(
      <RouterCard
        router={router({
          ...statusOf('device-restricted'),
          router: { ...info, idleDhcpBridges: ['BridgeAll'] },
        })}
      />,
    );
    expect(screen.getByText(/Semua DHCP Server di BridgeAll nonaktif/)).toBeInTheDocument();
  });

  test('found-elsewhere mendaftar perangkat dengan alamatnya', () => {
    render(
      <RouterCard
        router={router(
          statusOf('found-elsewhere', {
            found: [
              { identity: 'Router B', board: 'RB850Gx2', addresses: ['192.168.88.7'] },
              { identity: '', board: '', addresses: ['10.0.0.9', '10.0.1.9'] },
            ],
          }),
        )}
      />,
    );
    expect(screen.getByText(/Router B · RB850Gx2 · 192\.168\.88\.7/)).toBeInTheDocument();
    expect(screen.getByText(/Tanpa nama · 10\.0\.0\.9, 10\.0\.1\.9/)).toBeInTheDocument();
  });

  test('jenis verdict berupa nama properti prototipe dianggap tak dikenal', () => {
    render(
      <RouterCard
        router={router(
          statusOf('ok', { verdict: { kind: 'toString' as unknown as Kind, message: 'x' } }),
        )}
      />,
    );
    expect(
      screen.getByText(
        'Status router belum dikenali aplikasi. Tekan Periksa lagi, atau perbarui aplikasi.',
      ),
    ).toBeInTheDocument();
  });

  test('jenis verdict tak dikenal menampilkan pesan umum', () => {
    render(
      <RouterCard
        router={router(
          statusOf('ok', { verdict: { kind: 'baru-lagi' as unknown as Kind, message: 'x' } }),
        )}
      />,
    );
    expect(
      screen.getByText(
        'Status router belum dikenali aplikasi. Tekan Periksa lagi, atau perbarui aplikasi.',
      ),
    ).toBeInTheDocument();
  });
});

describe('RouterCard: tombol Periksa lagi', () => {
  test('memanggil check', async () => {
    const check = vi.fn(async () => undefined);
    render(<RouterCard router={router(statusOf('not-found'), { check })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Periksa lagi router' }));
    expect(check).toHaveBeenCalledOnce();
  });

  test('dinonaktifkan saat busy', () => {
    render(<RouterCard router={router(statusOf('searching', { busy: true }))} />);
    // nama aksesibel memuat teks yang tampak (label-in-name)
    const button = screen.getByRole('button', { name: 'Memeriksa router…' });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('Memeriksa…');
    expect(screen.queryByRole('button', { name: 'Periksa lagi router' })).toBeNull();
  });

  test('ditunda (inject berjalan): tombol nonaktif dan petunjuk tampil sebagai teks', () => {
    render(<RouterCard router={router(statusOf('not-found', { paused: true }))} />);
    expect(screen.getByRole('button', { name: 'Periksa lagi router' })).toBeDisabled();
    expect(screen.getByText('Pemeriksaan ditunda selama inject berjalan.')).toBeInTheDocument();
  });

  test('tanpa paused: tak ada petunjuk ditunda', () => {
    render(<RouterCard router={router(statusOf('not-found'))} />);
    expect(screen.queryByText(/ditunda/)).toBeNull();
  });
});

describe('RouterCard: rotasi kredensial (langkah 4)', () => {
  test('rotation-failed: pesan "akan dicoba lagi" tampil, warna warning (bukan destructive)', () => {
    render(
      <RouterCard
        router={router(statusOf('auth-failed', { router: null, rotation: 'rotation-failed' }))}
      />,
    );
    const message = screen.getByText('Rotasi sandi gagal, akan dicoba lagi.');
    expect(message).toBeInTheDocument();
    // Minor #9 (perbaikan final putaran whole-branch, review akhir): urgensi PALING rendah dari tiga pesan
    // rotasi (dicoba lagi otomatis) -- TETAP warning, beda dari dua keadaan yang butuh tindakan manual di bawah.
    expect(message).toHaveClass('text-warning-text');
    expect(message).not.toHaveClass('text-destructive-text');
  });

  test('unverified: pesan "perlu pengecekan manual" tampil, warna destructive (Minor #9)', () => {
    render(
      <RouterCard
        router={router(statusOf('auth-failed', { router: null, rotation: 'unverified' }))}
      />,
    );
    const message = screen.getByText('Rotasi sandi perlu pengecekan manual.');
    expect(message).toBeInTheDocument();
    // Minor #9: SEBELUMNYA `text-warning-text`, menyamakan tampilan dengan 'rotation-failed' yang urgensinya
    // jauh lebih rendah (hanya dicoba lagi otomatis) -- kasus genting ini butuh pengecekan manual.
    expect(message).toHaveClass('text-destructive-text');
  });

  // G5 (Global Constraint, spek §5.2): kegagalan rotasi HARUS tampil di kartu, tak boleh disembunyikan diam-
  // diam. 'unknown-credentials' adalah kasus PALING berbahaya (sandi aktif DAN sandi cache SAMA-SAMA ditolak
  // router) -- temuan review Task 3 putaran perbaikan: sebelumnya TANPA pesan sama sekali, melanggar G5.
  test('unknown-credentials: pesan "tidak dikenali sama sekali" tampil (G5 -- kasus paling berbahaya), warna destructive (Minor #9)', () => {
    render(
      <RouterCard
        router={router(statusOf('auth-failed', { router: null, rotation: 'unknown-credentials' }))}
      />,
    );
    const message = screen.getByText(
      'Rotasi sandi tidak dapat dicoba, kredensial tidak dikenali sama sekali -- masukkan sandi yang benar secara manual.',
    );
    expect(message).toBeInTheDocument();
    expect(message).toHaveClass('text-destructive-text');
  });

  test('rotated, unchanged, dan tak ada rotasi sama sekali: tanpa pesan rotasi', () => {
    const noMessage = ['rotated', 'unchanged', undefined] as const;
    for (const rotation of noMessage) {
      const { unmount } = render(<RouterCard router={router(statusOf('ok', { rotation }))} />);
      expect(screen.queryByText(/[Rr]otasi sandi/)).toBeNull();
      unmount();
    }
  });
});

describe('RouterCard: tombol Terapkan konfigurasi (langkah 3)', () => {
  test('tampil hanya bila onApply ada, verdict ok, dan tidak paused; memanggil onApply', async () => {
    const onApply = vi.fn();
    render(<RouterCard router={router(statusOf('ok'))} onApply={onApply} />);
    const button = screen.getByRole('button', { name: 'Terapkan konfigurasi…' });
    await userEvent.click(button);
    expect(onApply).toHaveBeenCalledOnce();
  });

  test('setup dari pabrik hanya ditawarkan saat router tak ada di alamatnya atau sandinya lain', () => {
    const onSetup = vi.fn();
    const name = 'Siapkan router dari pabrik…';
    for (const kind of ['not-found', 'found-elsewhere', 'auth-failed'] as const) {
      const { unmount } = render(<RouterCard router={router(statusOf(kind))} onSetup={onSetup} />);
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
      unmount();
    }
    for (const status of [statusOf('ok'), statusOf('not-found', { paused: true })]) {
      const { unmount } = render(<RouterCard router={router(status)} onSetup={onSetup} />);
      expect(screen.queryByRole('button', { name })).toBeNull();
      unmount();
    }
  });

  test('tanpa onApply: tombol tidak tampil walau verdict ok', () => {
    render(<RouterCard router={router(statusOf('ok'))} />);
    expect(screen.queryByRole('button', { name: 'Terapkan konfigurasi…' })).toBeNull();
  });

  test('verdict bukan ok: tombol tidak tampil walau onApply ada', () => {
    render(<RouterCard router={router(statusOf('not-found'))} onApply={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Terapkan konfigurasi…' })).toBeNull();
  });

  test('paused: tombol tidak tampil walau verdict ok dan onApply ada', () => {
    render(<RouterCard router={router(statusOf('ok', { paused: true }))} onApply={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Terapkan konfigurasi…' })).toBeNull();
  });
});

describe('RouterCard: device-mode', () => {
  const request = vi.fn(async () => undefined);
  const advanced = (phase: 'idle' | 'waiting') => ({ phase, error: null, request });

  test('tombol hanya saat device-mode membatasi dan tidak ditunda inject', async () => {
    const card = (status: RouterStatus) => (
      <RouterCard router={router(status, { advanced: advanced('idle') })} />
    );
    const name = 'Minta device-mode advanced';
    const { rerender } = render(card(statusOf('device-restricted')));
    await userEvent.click(screen.getByRole('button', { name }));
    expect(request).toHaveBeenCalledOnce();
    rerender(card(statusOf('device-restricted', { paused: true })));
    expect(screen.queryByRole('button', { name })).toBeNull();
    rerender(card(statusOf('ok')));
    expect(screen.queryByRole('button', { name })).toBeNull();
  });

  test('galat permintaan hanya tampil selama device-mode masih membatasi', () => {
    const card = (status: RouterStatus) => (
      <RouterCard
        router={router(status, {
          advanced: { phase: 'idle', error: 'device-mode-attempts', request },
        })}
      />
    );
    const { rerender } = render(card(statusOf('device-restricted')));
    expect(screen.getByText(/sudah tiga kali diminta/)).toBeInTheDocument();
    rerender(card(statusOf('ok')));
    expect(screen.queryByText(/sudah tiga kali diminta/)).toBeNull();
  });

  test('panduan cabut daya tetap tampil saat router mati', () => {
    render(
      <RouterCard router={router(statusOf('not-found'), { advanced: advanced('waiting') })} />,
    );
    expect(screen.getByText('Cabut daya router sekarang')).toBeInTheDocument();
  });
});
