import type { NetworkStatus } from '@countrylock/bridge-contract';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { pickSelect } from '@/test/link-field';
import { createFakeNetworkStatus } from '../fake-bridge';
import type { UseNetwork } from '../use-network';
import { NetworkCard } from './network-card';

function verdictOf(
  kind: NetworkStatus['verdict']['kind'],
  patch: Partial<NetworkStatus['verdict']> = {},
): NetworkStatus['verdict'] {
  return { ...createFakeNetworkStatus().verdict, kind, message: `Pesan ${kind}`, ...patch };
}

function statusOf(
  kind: NetworkStatus['verdict']['kind'],
  patch: Partial<NetworkStatus> = {},
  verdict: Partial<NetworkStatus['verdict']> = {},
): NetworkStatus {
  return createFakeNetworkStatus({
    verdict: verdictOf(kind, verdict),
    held: kind === 'ok' || kind === 'no-bundle' ? null : `Pesan ${kind}`,
    ...patch,
  });
}

/** Konfirmasi yang dikirim kartu (keputusan 36): fix + adapter + alamat dari status dasar fake. */
const CONFIRM = (fix: 'add' | 'fix-prefix' | 'disable-dhcp') => ({
  fix,
  adapterMac: 'AA-BB-CC-00-00-01',
  computerIp: '192.168.1.20',
  prefixLength: 24,
});

function network(status: NetworkStatus | null, patch: Partial<UseNetwork> = {}): UseNetwork {
  return {
    supported: true,
    status,
    applyResult: null,
    check: vi.fn(async () => undefined),
    apply: vi.fn(async () => undefined),
    setAdapter: vi.fn(async () => undefined),
    bypass: vi.fn(),
    ...patch,
  };
}

describe('NetworkCard: kapan tampil', () => {
  test('tidak tampil bila jembatan tak mendukung, status belum ada, atau tak ada bundel', () => {
    const { container, rerender } = render(
      <NetworkCard network={network(statusOf('ok'), { supported: false })} />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(<NetworkCard network={network(null)} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<NetworkCard network={network(statusOf('no-bundle', { expected: null }))} />);
    expect(container).toBeEmptyDOMElement();
  });

  test('ok: menampilkan pesan, adapter, IP bundel, dan Periksa lagi', async () => {
    const net = network(statusOf('ok'));
    render(<NetworkCard network={net} />);
    expect(screen.getByText('Pesan ok')).toBeInTheDocument();
    expect(screen.getByText(/Ethernet/)).toBeInTheDocument();
    expect(screen.getByText(/192\.168\.1\.20\/24/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Perbaiki jaringan' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lanjut tanpa pemeriksaan' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Periksa lagi' }));
    expect(net.check).toHaveBeenCalledOnce();
  });
});

describe('NetworkCard: perbaiki jaringan', () => {
  const needsFix = () =>
    statusOf(
      'needs-fix',
      {
        planText:
          'Akan menambahkan 192.168.1.20/24 ke adapter Ethernet. Alamat lain tidak diubah. Windows akan meminta izin administrator.',
      },
      { fix: 'add' },
    );

  test('needs-fix: tombol membuka dialog berisi rencana; Jalankan memanggil apply', async () => {
    const net = network(needsFix());
    render(<NetworkCard network={net} />);
    await userEvent.click(screen.getByRole('button', { name: 'Perbaiki jaringan' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Akan menambahkan 192.168.1.20/24 ke adapter Ethernet.');
    expect(dialog).toHaveTextContent('Windows akan meminta izin administrator');
    expect(net.apply).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Jalankan' }));
    expect(net.apply).toHaveBeenCalledOnce();
    expect(net.apply).toHaveBeenCalledWith(CONFIRM('add'));
  });

  test('Batal di dialog tidak memanggil apply', async () => {
    const net = network(needsFix());
    render(<NetworkCard network={net} />);
    await userEvent.click(screen.getByRole('button', { name: 'Perbaiki jaringan' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Batal' }));
    expect(net.apply).not.toHaveBeenCalled();
  });

  test('needs-fix tanpa tombol (menunggu Windows): tidak ada Perbaiki jaringan', () => {
    render(<NetworkCard network={network(statusOf('needs-fix', {}, { fix: null }))} />);
    expect(screen.queryByRole('button', { name: 'Perbaiki jaringan' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
  });

  test('sedang diperbaiki: tombol nonaktif dan berlabel proses', () => {
    render(<NetworkCard network={network({ ...needsFix(), busy: true })} />);
    expect(screen.getByRole('button', { name: /Memperbaiki/ })).toBeDisabled();
  });

  test('hasil terakhir ditampilkan: dibatalkan dan gagal', () => {
    const { rerender } = render(
      <NetworkCard
        network={network(needsFix(), { applyResult: { ok: false, reason: 'cancelled' } })}
      />,
    );
    expect(screen.getByText(/dibatalkan/i)).toBeInTheDocument();
    rerender(
      <NetworkCard
        network={network(needsFix(), { applyResult: { ok: false, reason: 'failed' } })}
      />,
    );
    expect(screen.getByText(/belum berhasil/i)).toBeInTheDocument();
  });

  // Perbaikan final item #4 (K14): `network.apply` ditolak dengan reason BARU `'router-applying'` selama
  // penerapan konfigurasi router (`routerSync.backupAndApply`) sedang menulis router -- pesan ini KHUSUS,
  // berbeda dari "dibatalkan"/"belum berhasil" di atas, supaya operator tahu KENAPA (bukan sekadar gagal).
  // Minor #3 (putaran 3): teks diubah menjadi NETRAL ("menyinkronkan", bukan "penerapan ... sedang berjalan")
  // karena flag ini sejak Penting #1 juga dipicu jalur silent-write yang tak dimulai operator.
  test('hasil terakhir "router-applying" (K14): pesan menyebut perangkat sedang menyinkronkan konfigurasi router', () => {
    render(
      <NetworkCard
        network={network(needsFix(), { applyResult: { ok: false, reason: 'router-applying' } })}
      />,
    );
    expect(screen.getByText(/menyinkronkan konfigurasi router/i)).toBeInTheDocument();
  });
});

describe('NetworkCard: konfirmasi terikat ke tindakan (I2)', () => {
  type Fix = 'add' | 'fix-prefix' | 'disable-dhcp';
  const withFix = (fix: Fix | null, kind: NetworkStatus['verdict']['kind'] = 'needs-fix') =>
    statusOf(kind, { planText: fix === null ? null : `Rencana ${fix}.` }, { fix });

  test('fix dibekukan saat dialog dibuka: yang dikirim tetap yang dikonfirmasi walau status diperbarui dengan fix sama', async () => {
    const apply = vi.fn(async () => undefined);
    const { rerender } = render(<NetworkCard network={network(withFix('add'), { apply })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Perbaiki jaringan' }));
    await screen.findByRole('alertdialog');
    rerender(<NetworkCard network={network({ ...withFix('add'), checkedAt: 99 }, { apply })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Jalankan' }));
    expect(apply).toHaveBeenCalledWith(CONFIRM('add'));
  });

  test('adapter berganti saat dialog terbuka (fix sama): dialog menutup, pesan tampil, tidak menjalankan apa pun', async () => {
    const apply = vi.fn(async () => undefined);
    const { rerender } = render(<NetworkCard network={network(withFix('add'), { apply })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Perbaiki jaringan' }));
    await screen.findByRole('alertdialog');
    const other = statusOf(
      'needs-fix',
      { planText: 'Rencana add.' },
      { fix: 'add', adapterMac: 'AA-BB-CC-00-00-02', adapterName: 'Ethernet 2' },
    );
    rerender(<NetworkCard network={network(other, { apply })} />);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByText('Keadaan jaringan berubah, coba lagi.')).toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
  });

  test('alamat bundel berganti saat dialog terbuka (fix dan adapter sama): dialog menutup dan pesan tampil', async () => {
    const apply = vi.fn(async () => undefined);
    const { rerender } = render(<NetworkCard network={network(withFix('add'), { apply })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Perbaiki jaringan' }));
    await screen.findByRole('alertdialog');
    const moved = { ...withFix('add'), expected: { computerIp: '10.9.0.50', prefixLength: 24 } };
    rerender(<NetworkCard network={network(moved, { apply })} />);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByText('Keadaan jaringan berubah, coba lagi.')).toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
  });

  test('keputusan 37: prefixLength bundel berubah saat dialog terbuka (IP sama): dialog menutup dan pesan tampil', async () => {
    const apply = vi.fn(async () => undefined);
    const { rerender } = render(<NetworkCard network={network(withFix('add'), { apply })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Perbaiki jaringan' }));
    await screen.findByRole('alertdialog');
    const wider = { ...withFix('add'), expected: { computerIp: '192.168.1.20', prefixLength: 16 } };
    rerender(<NetworkCard network={network(wider, { apply })} />);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByText('Keadaan jaringan berubah, coba lagi.')).toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
  });

  test('fix berubah saat dialog terbuka: dialog menutup sendiri, memberi tahu singkat, dan tidak menjalankan apa pun', async () => {
    const apply = vi.fn(async () => undefined);
    const { rerender } = render(<NetworkCard network={network(withFix('add'), { apply })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Perbaiki jaringan' }));
    await screen.findByRole('alertdialog');
    rerender(<NetworkCard network={network(withFix('disable-dhcp', 'dhcp'), { apply })} />);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByText('Keadaan jaringan berubah, coba lagi.')).toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Matikan DHCP dan perbaiki' })).toBeInTheDocument();
  });

  test('fix hilang saat dialog terbuka: dialog menutup; tak ada yang bisa diulang, jadi tak ada pesan', async () => {
    const apply = vi.fn(async () => undefined);
    const { rerender } = render(<NetworkCard network={network(withFix('add'), { apply })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Perbaiki jaringan' }));
    await screen.findByRole('alertdialog');
    rerender(<NetworkCard network={network(withFix(null, 'ok'), { apply })} />);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.queryByText('Keadaan jaringan berubah, coba lagi.')).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  async function raiseChangedNotice(apply: UseNetwork['apply'], check: UseNetwork['check']) {
    const view = render(<NetworkCard network={network(withFix('add'), { apply, check })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Perbaiki jaringan' }));
    await screen.findByRole('alertdialog');
    view.rerender(
      <NetworkCard network={network(withFix('disable-dhcp', 'dhcp'), { apply, check })} />,
    );
    await screen.findByText('Keadaan jaringan berubah, coba lagi.');
    return view;
  }

  test('pesan "berubah" tidak menempel: hilang saat Periksa lagi ditekan', async () => {
    const check = vi.fn(async () => undefined);
    await raiseChangedNotice(
      vi.fn(async () => undefined),
      check,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Periksa lagi' }));
    expect(check).toHaveBeenCalledOnce();
    expect(screen.queryByText('Keadaan jaringan berubah, coba lagi.')).toBeNull();
  });

  test('pesan "berubah" hilang saat fix berikutnya muncul atau fix menjadi null; bertahan selama fix yang sama', async () => {
    const apply = vi.fn(async () => undefined);
    const check = vi.fn(async () => undefined);
    const view = await raiseChangedNotice(apply, check);
    // Status diperbarui dengan fix yang sama: pesan tetap.
    view.rerender(
      <NetworkCard
        network={network({ ...withFix('disable-dhcp', 'dhcp'), checkedAt: 7 }, { apply, check })}
      />,
    );
    expect(screen.getByText('Keadaan jaringan berubah, coba lagi.')).toBeInTheDocument();
    // Fix baru yang valid: pesan hilang.
    view.rerender(<NetworkCard network={network(withFix('add'), { apply, check })} />);
    await waitFor(() =>
      expect(screen.queryByText('Keadaan jaringan berubah, coba lagi.')).toBeNull(),
    );
    // Dan tak muncul lagi saat fix kembali ke yang lama.
    view.rerender(
      <NetworkCard network={network(withFix('disable-dhcp', 'dhcp'), { apply, check })} />,
    );
    expect(screen.queryByText('Keadaan jaringan berubah, coba lagi.')).toBeNull();
  });

  test('pesan "berubah" hilang saat fix menjadi null', async () => {
    const apply = vi.fn(async () => undefined);
    const check = vi.fn(async () => undefined);
    const view = await raiseChangedNotice(apply, check);
    view.rerender(<NetworkCard network={network(withFix(null, 'ok'), { apply, check })} />);
    await waitFor(() =>
      expect(screen.queryByText('Keadaan jaringan berubah, coba lagi.')).toBeNull(),
    );
  });

  test('hasil stale dari proses utama memakai pesan yang sama; dhcp-not-restored memberi langkah manual', () => {
    const { rerender } = render(
      <NetworkCard
        network={network(withFix('add'), { applyResult: { ok: false, reason: 'stale' } })}
      />,
    );
    expect(screen.getByText('Keadaan jaringan berubah, coba lagi.')).toBeInTheDocument();
    rerender(
      <NetworkCard
        network={network(withFix(null, 'dhcp'), {
          applyResult: { ok: false, reason: 'dhcp-not-restored' },
        })}
      />,
    );
    const note = screen.getByText(/DHCP/, { selector: 'p[role="status"]' });
    expect(note).toHaveTextContent('nyalakan');
    expect(note).toHaveTextContent('Windows');
  });

  test('M8: kind tak dikenal (UI lebih lama dari desktop) tetap tampil dengan warna dan teks aman', () => {
    const base = statusOf('ok');
    const unknown = {
      ...base,
      verdict: { ...base.verdict, kind: 'jenis-baru' as never, message: '' },
    };
    render(<NetworkCard network={network(unknown)} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('data-color', 'warning');
    expect(alert).toHaveTextContent('belum dikenali');
    expect(screen.getByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
  });

  test('M8: kind tak dikenal dengan pesan dari desktop memakai pesan itu', () => {
    const base = statusOf('ok');
    const unknown = {
      ...base,
      verdict: { ...base.verdict, kind: 'jenis-baru' as never, message: 'Pesan dari desktop' },
    };
    render(<NetworkCard network={network(unknown)} />);
    expect(screen.getByText('Pesan dari desktop')).toBeInTheDocument();
  });
});

describe('NetworkCard: DHCP (keputusan 34)', () => {
  const PLAN =
    'Akan mematikan DHCP di adapter Ethernet: alamat otomatis dari DHCP hilang, serta gateway dan DNS otomatis tidak berlaku. Alamat 192.168.1.20/24 ditambahkan sebagai alamat statis; alamat lain tidak diubah. Windows akan meminta izin administrator.';
  const dhcp = () => statusOf('dhcp', { planText: PLAN }, { fix: 'disable-dhcp' });

  test('tombol "Matikan DHCP dan perbaiki" membuka dialog konfirmasi berisi planText; Jalankan memanggil apply', async () => {
    const net = network(dhcp());
    render(<NetworkCard network={net} />);
    expect(screen.queryByRole('button', { name: 'Perbaiki jaringan' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Matikan DHCP dan perbaiki' }));
    const dialog = await screen.findByRole('alertdialog');
    // Dialog khusus: judul menyebut DHCP, beda dari dialog "Perbaiki jaringan" biasa.
    expect(dialog).toHaveTextContent('Matikan DHCP');
    expect(dialog).not.toHaveTextContent('Perbaiki jaringan komputer?');
    expect(dialog).toHaveTextContent('alamat otomatis dari DHCP hilang');
    expect(dialog).toHaveTextContent('Windows akan meminta izin administrator');
    expect(net.apply).not.toHaveBeenCalled();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Matikan DHCP dan perbaiki' }),
    );
    expect(net.apply).toHaveBeenCalledOnce();
    expect(net.apply).toHaveBeenCalledWith(CONFIRM('disable-dhcp'));
  });

  test('Batal tidak memanggil apply', async () => {
    const net = network(dhcp());
    render(<NetworkCard network={net} />);
    await userEvent.click(screen.getByRole('button', { name: 'Matikan DHCP dan perbaiki' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Batal' }));
    expect(net.apply).not.toHaveBeenCalled();
  });

  test('tanpa fix (adapter pembawa internet): hanya pesan dan Periksa lagi; tak ada tombol apa pun untuk DHCP', () => {
    render(<NetworkCard network={network(statusOf('dhcp', {}, { fix: null }))} />);
    expect(screen.getByText('Pesan dhcp')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /DHCP/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Perbaiki jaringan' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lanjut tanpa pemeriksaan' })).toBeNull();
  });

  test('tanpa fix dengan adapter lain tersedia: Select adapter tetap ada', async () => {
    const choices = [
      { mac: 'AA-BB-CC-00-00-01', name: 'Ethernet', carriesInternet: true },
      { mac: 'AA-BB-CC-00-00-02', name: 'Ethernet 2', carriesInternet: false },
    ];
    const net = network(
      statusOf(
        'dhcp',
        {},
        { fix: null, adapterMac: 'AA-BB-CC-00-00-01', adapterName: 'Ethernet', choices },
      ),
    );
    render(<NetworkCard network={net} />);
    await pickSelect(screen, 'Adapter Ethernet', /Ethernet 2/);
    expect(net.setAdapter).toHaveBeenCalledWith('AA-BB-CC-00-00-02');
  });

  test('sedang diperbaiki: tombol nonaktif', () => {
    render(<NetworkCard network={network({ ...dhcp(), busy: true })} />);
    expect(screen.getByRole('button', { name: /Memperbaiki/ })).toBeDisabled();
  });
});

describe('NetworkCard: pilih adapter', () => {
  const choices = [
    { mac: 'AA-BB-CC-00-00-01', name: 'Ethernet', carriesInternet: false },
    { mac: 'AA-BB-CC-00-00-02', name: 'Ethernet 2', carriesInternet: true },
  ];

  test('choose-adapter: Select adapter, adapter pembawa internet diberi peringatan, dan setAdapter dipanggil', async () => {
    const net = network(
      statusOf('choose-adapter', {}, { adapterMac: null, adapterName: null, choices }),
    );
    render(<NetworkCard network={net} />);
    await pickSelect(screen, 'Adapter Ethernet', /Ethernet 2/);
    expect(net.setAdapter).toHaveBeenCalledWith('AA-BB-CC-00-00-02');
    expect(screen.getByText(/dipakai untuk internet/i)).toBeInTheDocument();
  });

  test('choose-adapter dengan SATU pilihan pembawa internet: Select tetap tampil, peringatan, dan dapat dipilih', async () => {
    const one = [{ mac: 'AA-BB-CC-00-00-01', name: 'Ethernet', carriesInternet: true }];
    const net = network(
      statusOf('choose-adapter', {}, { adapterMac: null, adapterName: null, choices: one }),
    );
    render(<NetworkCard network={net} />);
    await pickSelect(screen, 'Adapter Ethernet', /Ethernet/);
    expect(net.setAdapter).toHaveBeenCalledWith('AA-BB-CC-00-00-01');
    expect(screen.getByText(/dipakai untuk internet/i)).toBeInTheDocument();
  });

  test('no-adapter: hanya pesan dan Periksa lagi, tanpa Select', () => {
    render(<NetworkCard network={network(statusOf('no-adapter', {}, { choices: [] }))} />);
    expect(screen.queryByRole('combobox', { name: 'Adapter Ethernet' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
  });

  test('satu adapter saja: tak ada Select', () => {
    render(<NetworkCard network={network(statusOf('ok', {}, { choices: choices.slice(0, 1) }))} />);
    expect(screen.queryByRole('combobox', { name: 'Adapter Ethernet' })).toBeNull();
  });

  test('adapter sudah terpilih tetapi ada dua: Select menampilkan pilihan sekarang dan boleh diganti', async () => {
    const net = network(
      statusOf('cable', {}, { adapterMac: 'AA-BB-CC-00-00-01', adapterName: 'Ethernet', choices }),
    );
    render(<NetworkCard network={net} />);
    expect(screen.getByRole('combobox', { name: 'Adapter Ethernet' })).toHaveValue('Ethernet');
    await pickSelect(screen, 'Adapter Ethernet', /Ethernet 2/);
    expect(net.setAdapter).toHaveBeenCalledWith('AA-BB-CC-00-00-02');
  });
});

describe('NetworkCard: pintasan', () => {
  test('unavailable: Periksa lagi dan Lanjut tanpa pemeriksaan; konfirmasi lalu bypass', async () => {
    const net = network(statusOf('unavailable'));
    render(<NetworkCard network={net} />);
    expect(screen.getByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Lanjut tanpa pemeriksaan' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('tidak dapat diperiksa');
    expect(net.bypass).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Lanjut' }));
    expect(net.bypass).toHaveBeenCalledOnce();
  });

  test('Batal di dialog pintasan tidak memanggil bypass', async () => {
    const net = network(statusOf('unavailable'));
    render(<NetworkCard network={net} />);
    await userEvent.click(screen.getByRole('button', { name: 'Lanjut tanpa pemeriksaan' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Batal' }));
    expect(net.bypass).not.toHaveBeenCalled();
  });

  test('pintasan sudah aktif: kartu menyatakannya dan tombol pintasan hilang', () => {
    render(
      <NetworkCard network={network(statusOf('unavailable', { bypassed: true, held: null }))} />,
    );
    expect(screen.getByText(/pemeriksaan jaringan dilewati/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lanjut tanpa pemeriksaan' })).toBeNull();
  });

  test.each([
    'cable',
    'adapter-off',
    'conflict',
    'bundle-inconsistent',
    'needs-fix',
    'checking',
  ] as const)('verdict %s tidak menawarkan pintasan', async (kind) => {
    render(<NetworkCard network={network(statusOf(kind, {}, { fix: null }))} />);
    expect(screen.getByText(`Pesan ${kind}`)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Lanjut tanpa pemeriksaan' })).toBeNull(),
    );
  });

  test.each(['cable', 'adapter-off', 'conflict', 'bundle-inconsistent'] as const)(
    '%s: hanya pesan dan Periksa lagi',
    (kind) => {
      render(<NetworkCard network={network(statusOf(kind))} />);
      expect(screen.queryByRole('button', { name: 'Perbaiki jaringan' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Periksa lagi' })).toBeInTheDocument();
    },
  );
});
