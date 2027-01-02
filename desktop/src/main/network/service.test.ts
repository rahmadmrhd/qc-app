import type {
  ExpectedNetwork,
  NetAdapter,
  NetAddress,
  NetworkApplyRequest,
  NetworkFix,
  NetworkSnapshot,
  NetworkStatus,
} from '@countrylock/network';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Settings } from '../settings';
import type { ApplyResult } from './apply';
import { createNetworkService } from './service';

const EXPECTED: ExpectedNetwork = {
  computerIp: '10.3.1.50',
  prefixLength: 24,
  routerIp: '10.3.1.1',
};

const addr = (ip: string, over: Partial<NetAddress> = {}): NetAddress => ({
  ip,
  prefixLength: 24,
  state: 'preferred',
  ...over,
});

const eth = (addresses: NetAddress[] = [], over: Partial<NetAdapter> = {}): NetAdapter => ({
  mac: 'AA-BB-CC-00-00-01',
  name: 'Ethernet',
  index: 12,
  status: 'up',
  hardware: true,
  wired: true,
  carriesDefaultRoute: false,
  defaultGateways: [],
  dhcp: false,
  addresses,
  ...over,
});

/** Konfirmasi operator (keputusan 36): fix + adapter + alamat yang dibaca di dialog. */
const req = (fix: NetworkFix, over: Partial<NetworkApplyRequest> = {}): NetworkApplyRequest => ({
  fix,
  adapterMac: 'AA-BB-CC-00-00-01',
  computerIp: '10.3.1.50',
  prefixLength: 24,
  ...over,
});

const snap = (...adapters: NetAdapter[]): NetworkSnapshot => ({ adapters });

interface Deferred<T> {
  promise: Promise<T>;
  resolve(v: T): void;
  reject(e: unknown): void;
}
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(opts: { expected?: ExpectedNetwork | null; periodMs?: number } = {}) {
  let expected: ExpectedNetwork | null = opts.expected === undefined ? EXPECTED : opts.expected;
  let stored: Settings = {
    serverUrl: 'https://qc.rhd.my.id',
    ethernetAdapterMac: null,
    ocrComputerId: null,
    ocrEpoch: null,
  };
  let clock = 1000;
  let expectedThrows = 0;
  const reads: Array<() => Promise<NetworkSnapshot>> = [];
  const readNetwork = vi.fn(async () => {
    const next = reads.shift();
    if (!next) throw new Error('tidak ada pembacaan terjadwal');
    return next();
  });
  const applyIp = vi.fn(async (): Promise<ApplyResult> => ({ ok: true }));
  const ping = vi.fn(async () => false);
  const svc = createNetworkService({
    readNetwork,
    applyIp,
    ping,
    settings: {
      get: () => ({ ...stored }),
      set: (patch) => {
        stored = { ...stored, ...patch };
      },
    },
    expected: () => {
      if (expectedThrows > 0) {
        expectedThrows -= 1;
        throw new Error('expected() rusak');
      }
      return expected;
    },
    now: () => clock++,
    periodMs: opts.periodMs ?? 60_000,
  });
  const events: NetworkStatus[] = [];
  svc.onChange((s) => events.push(s));
  return {
    svc,
    readNetwork,
    applyIp,
    ping,
    events,
    reads,
    queue(...items: Array<NetworkSnapshot | Error | (() => Promise<NetworkSnapshot>)>) {
      for (const item of items) {
        reads.push(
          typeof item === 'function'
            ? item
            : item instanceof Error
              ? async () => {
                  throw item;
                }
              : async () => item,
        );
      }
    },
    /** `expected()` melempar pada `n` panggilan berikutnya (galat tak terduga di tengah apply). */
    failExpected(n: number) {
      expectedThrows = n;
    },
    setExpected(next: ExpectedNetwork | null) {
      expected = next;
    },
    settings: () => stored,
  };
}

const NEEDS_ADD = snap(eth());
const OK = snap(eth([addr('10.3.1.50')]));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('keadaan awal', () => {
  test('awal checking dan menahan inject', () => {
    const { svc } = setup();
    const s = svc.status();
    expect(s.verdict.kind).toBe('checking');
    expect(s.held).toBe('Memeriksa jaringan komputer…');
    expect(s.expected).toEqual({ computerIp: '10.3.1.50', prefixLength: 24 });
    expect(svc.heldReason()).toBe(s.held);
  });

  test('tanpa bundel: no-bundle, tidak menahan, dan tidak menjalankan PowerShell', async () => {
    const { svc, readNetwork } = setup({ expected: null });
    expect(svc.status().verdict.kind).toBe('no-bundle');
    expect(svc.status().held).toBeNull();
    expect(svc.status().expected).toBeNull();
    const s = await svc.check();
    expect(s.verdict.kind).toBe('no-bundle');
    expect(readNetwork).not.toHaveBeenCalled();
  });

  test('check() membaca lalu menilai', async () => {
    const t = setup();
    t.queue(OK);
    const s = await t.svc.check();
    expect(s.verdict.kind).toBe('ok');
    expect(s.held).toBeNull();
    expect(s.checkedAt).not.toBeNull();
  });
});

describe('satu pemeriksaan pada satu waktu', () => {
  test('check() ganda bersamaan = satu pembacaan', async () => {
    const t = setup();
    const gate = defer<NetworkSnapshot>();
    t.queue(() => gate.promise);
    const a = t.svc.check();
    const b = t.svc.check();
    gate.resolve(OK);
    const [sa, sb] = await Promise.all([a, b]);
    expect(t.readNetwork).toHaveBeenCalledTimes(1);
    expect(sa.verdict.kind).toBe('ok');
    expect(sb.verdict.kind).toBe('ok');
  });
});

describe('bundel', () => {
  test('bundleChanged() kembali ke checking lalu memeriksa', async () => {
    const t = setup();
    t.queue(OK);
    await t.svc.check();
    expect(t.svc.status().verdict.kind).toBe('ok');

    const gate = defer<NetworkSnapshot>();
    t.queue(() => gate.promise);
    t.setExpected({ computerIp: '10.9.0.50', prefixLength: 24, routerIp: '10.9.0.1' });
    t.svc.bundleChanged();
    expect(t.svc.status().verdict.kind).toBe('checking');
    expect(t.svc.status().held).not.toBeNull();
    gate.resolve(OK);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.svc.status().verdict.kind).toBe('needs-fix');
  });

  test('bundel dihapus: no-bundle dan tidak menahan', async () => {
    const t = setup();
    t.queue(OK);
    await t.svc.check();
    t.setExpected(null);
    t.svc.bundleChanged();
    expect(t.svc.status().verdict.kind).toBe('no-bundle');
    expect(t.svc.heldReason()).toBeNull();
  });
});

describe('pembacaan gagal', () => {
  test('gagal pada pembacaan pertama = unavailable', async () => {
    const t = setup();
    t.queue(new Error('powershell diblokir'));
    const s = await t.svc.check();
    expect(s.verdict.kind).toBe('unavailable');
    expect(s.held).toBe(s.verdict.message);
  });

  test('pembacaan berkala yang gagal tidak mengubah verdict sukses terakhir', async () => {
    const t = setup({ periodMs: 1000 });
    t.queue(OK, new Error('sesaat'), new Error('lagi'));
    t.svc.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.svc.status().verdict.kind).toBe('ok');
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.readNetwork).toHaveBeenCalledTimes(3);
    expect(t.svc.status().verdict.kind).toBe('ok');
    expect(t.svc.status().held).toBeNull();
    t.svc.stop();
  });

  test('pemeriksaan berkala berjalan tiap periode dan berhenti setelah stop()', async () => {
    const t = setup({ periodMs: 1000 });
    t.queue(OK, OK, OK, OK);
    t.svc.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.readNetwork).toHaveBeenCalledTimes(3);
    t.svc.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.readNetwork).toHaveBeenCalledTimes(3);
  });

  test('tanpa bundel, timer tidak menjalankan PowerShell', async () => {
    const t = setup({ expected: null, periodMs: 1000 });
    t.svc.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.readNetwork).not.toHaveBeenCalled();
    t.svc.stop();
  });
});

describe('apply', () => {
  test('hanya jalan saat ada tombol perbaikan; selain itu not-needed', async () => {
    const t = setup();
    t.queue(OK);
    await t.svc.check();
    const r = await t.svc.apply(req('add'));
    expect(r.result).toEqual({ ok: false, reason: 'not-needed' });
    expect(t.applyIp).not.toHaveBeenCalled();
  });

  test('sebelum pembacaan pertama (checking) = not-needed', async () => {
    const t = setup();
    expect((await t.svc.apply(req('add'))).result).toEqual({ ok: false, reason: 'not-needed' });
  });

  test('ping dijawab = conflict tanpa memanggil applyIp', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, NEEDS_ADD);
    await t.svc.check();
    t.ping.mockResolvedValueOnce(true);
    const r = await t.svc.apply(req('add'));
    expect(t.ping).toHaveBeenCalledWith('10.3.1.50');
    expect(t.applyIp).not.toHaveBeenCalled();
    expect(r.result).toEqual({ ok: false, reason: 'conflict' });
    expect(r.status.verdict.kind).toBe('conflict');
    expect(r.status.verdict.fix).toBeNull();
    expect(r.status.held).not.toBeNull();
  });

  test('conflict hasil ping bertahan lewat pemeriksaan berkala, hilang pada pemeriksaan manual', async () => {
    const t = setup({ periodMs: 1000 });
    t.queue(NEEDS_ADD, NEEDS_ADD, NEEDS_ADD, NEEDS_ADD);
    await t.svc.check();
    t.ping.mockResolvedValueOnce(true);
    await t.svc.apply(req('add'));
    t.svc.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.svc.status().verdict.kind).toBe('conflict');
    t.svc.stop();
    const manual = await t.svc.check();
    expect(manual.verdict.kind).toBe('needs-fix');
    expect(manual.verdict.fix).toBe('add');
  });

  test('sukses: applyIp dipanggil dengan adapter dan angka bundel, lalu dibaca ulang jadi ok', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, OK);
    await t.svc.check();
    const r = await t.svc.apply(req('add'));
    expect(t.applyIp).toHaveBeenCalledTimes(1);
    expect(t.applyIp).toHaveBeenCalledWith({
      ip: '10.3.1.50',
      prefixLength: 24,
      interfaceIndex: 12,
      mac: 'AA-BB-CC-00-00-01',
      routerIp: '10.3.1.1',
      mode: 'add',
    });
    expect(r.result).toEqual({ ok: true });
    expect(r.status.verdict.kind).toBe('ok');
    expect(r.status.held).toBeNull();
    expect(r.status.busy).toBe(false);
  });

  test('fix-prefix: mode fix-prefix dan tanpa ping (alamat itu milik sendiri)', async () => {
    const t = setup();
    t.queue(snap(eth([addr('10.3.1.50', { prefixLength: 16 })])), OK);
    await t.svc.check();
    const r = await t.svc.apply(req('fix-prefix'));
    expect(t.ping).not.toHaveBeenCalled();
    expect(t.applyIp).toHaveBeenCalledWith(expect.objectContaining({ mode: 'fix-prefix' }));
    expect(r.status.verdict.kind).toBe('ok');
  });

  test.each(['cancelled', 'conflict', 'failed'] as const)(
    '%s: verdict dibaca ulang dan hasil dikembalikan',
    async (reason) => {
      const t = setup();
      t.queue(NEEDS_ADD, NEEDS_ADD);
      await t.svc.check();
      t.applyIp.mockResolvedValueOnce({ ok: false, reason });
      const r = await t.svc.apply(req('add'));
      expect(r.result).toEqual({ ok: false, reason });
      expect(t.readNetwork).toHaveBeenCalledTimes(2);
      expect(r.status.verdict.kind).toBe('needs-fix');
    },
  );

  test('applyIp melempar = failed', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, NEEDS_ADD);
    await t.svc.check();
    t.applyIp.mockRejectedValueOnce(new Error('boom'));
    expect((await t.svc.apply(req('add'))).result).toEqual({ ok: false, reason: 'failed' });
  });

  test('apply() saat busy = busy; status menandai busy selama apply', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, OK);
    await t.svc.check();
    const gate = defer<ApplyResult>();
    t.applyIp.mockReturnValueOnce(gate.promise);
    const first = t.svc.apply(req('add'));
    await vi.advanceTimersByTimeAsync(0);
    expect(t.svc.status().busy).toBe(true);
    const second = await t.svc.apply(req('add'));
    expect(second.result).toEqual({ ok: false, reason: 'busy' });
    expect(t.applyIp).toHaveBeenCalledTimes(1);
    gate.resolve({ ok: true });
    await first;
    expect(t.svc.status().busy).toBe(false);
  });

  test('check() saat apply berjalan tidak membaca (apply membaca ulang sendiri)', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, OK);
    await t.svc.check();
    const gate = defer<ApplyResult>();
    t.applyIp.mockReturnValueOnce(gate.promise);
    const applying = t.svc.apply(req('add'));
    await vi.advanceTimersByTimeAsync(0);
    await t.svc.check();
    expect(t.readNetwork).toHaveBeenCalledTimes(1);
    gate.resolve({ ok: true });
    await applying;
    expect(t.readNetwork).toHaveBeenCalledTimes(2);
  });

  test('pemeriksaan berkala tidak berjalan selama apply', async () => {
    const t = setup({ periodMs: 1000 });
    t.queue(NEEDS_ADD, OK);
    t.svc.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.svc.status().verdict.kind).toBe('needs-fix');
    const gate = defer<ApplyResult>();
    t.applyIp.mockReturnValueOnce(gate.promise);
    const applying = t.svc.apply(req('add'));
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.readNetwork).toHaveBeenCalledTimes(1);
    gate.resolve({ ok: true });
    await applying;
    expect(t.readNetwork).toHaveBeenCalledTimes(2);
    t.svc.stop();
  });

  test('bundel berganti saat apply jalan: diperiksa ulang setelahnya dengan angka baru', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, snap(eth([addr('10.3.1.50')])));
    await t.svc.check();
    const gate = defer<ApplyResult>();
    t.applyIp.mockReturnValueOnce(gate.promise);
    const applying = t.svc.apply(req('add'));
    await vi.advanceTimersByTimeAsync(0);
    t.setExpected({ computerIp: '10.9.0.50', prefixLength: 24, routerIp: '10.9.0.1' });
    t.svc.bundleChanged();
    expect(t.readNetwork).toHaveBeenCalledTimes(1);
    gate.resolve({ ok: true });
    const r = await applying;
    expect(t.readNetwork).toHaveBeenCalledTimes(2);
    expect(r.status.verdict.kind).toBe('needs-fix');
    expect(r.status.expected?.computerIp).toBe('10.9.0.50');
  });

  test('apply menunggu pembacaan yang sedang berjalan agar keputusan memakai data segar', async () => {
    const t = setup();
    const gate = defer<NetworkSnapshot>();
    t.queue(() => gate.promise, OK);
    const checking = t.svc.check();
    const applying = t.svc.apply(req('add'));
    gate.resolve(OK);
    await checking;
    const r = await applying;
    expect(r.result).toEqual({ ok: false, reason: 'not-needed' });
    expect(t.applyIp).not.toHaveBeenCalled();
  });
});

describe('setAdapter', () => {
  const two = snap(
    eth([addr('10.3.1.50')]),
    eth([], { mac: 'AA-BB-CC-00-00-02', name: 'Ethernet 2', index: 13 }),
  );

  test('menyimpan MAC ke pengaturan dan memeriksa ulang', async () => {
    const t = setup();
    t.queue(two, two);
    expect((await t.svc.check()).verdict.kind).toBe('choose-adapter');
    const s = await t.svc.setAdapter('AA-BB-CC-00-00-01');
    expect(t.settings().ethernetAdapterMac).toBe('AA-BB-CC-00-00-01');
    expect(t.readNetwork).toHaveBeenCalledTimes(2);
    expect(s.verdict.kind).toBe('ok');
  });

  test('MAC huruf kecil dinormalisasi; MAC tak sah diabaikan; null menghapus pilihan', async () => {
    const t = setup();
    t.queue(two, two, two);
    await t.svc.check();
    await t.svc.setAdapter('aa:bb:cc:00:00:02');
    expect(t.settings().ethernetAdapterMac).toBe('AA-BB-CC-00-00-02');
    await t.svc.setAdapter('zz');
    expect(t.settings().ethernetAdapterMac).toBe('AA-BB-CC-00-00-02');
    const s = await t.svc.setAdapter(null);
    expect(t.settings().ethernetAdapterMac).toBeNull();
    expect(s.verdict.kind).toBe('choose-adapter');
  });
});

describe('pintasan', () => {
  test('hanya berlaku saat unavailable dan melepas penahan', async () => {
    const t = setup();
    t.queue(new Error('diblokir'));
    await t.svc.check();
    expect(t.svc.heldReason()).not.toBeNull();
    const s = t.svc.bypass();
    expect(s.bypassed).toBe(true);
    expect(s.held).toBeNull();
    expect(t.svc.heldReason()).toBeNull();
  });

  test('di verdict lain bypass() tidak mengubah held', async () => {
    const t = setup();
    t.queue(NEEDS_ADD);
    await t.svc.check();
    const before = t.svc.status().held;
    const s = t.svc.bypass();
    expect(s.bypassed).toBe(false);
    expect(s.held).toBe(before);
    expect(before).not.toBeNull();
  });

  test('tak berlaku saat checking', () => {
    const t = setup();
    expect(t.svc.bypass().held).not.toBeNull();
  });

  test('dibuang saat pembacaan sukses berikutnya, jadi verdict ketidakcocokan menahan lagi', async () => {
    const t = setup();
    t.queue(new Error('diblokir'), NEEDS_ADD);
    await t.svc.check();
    t.svc.bypass();
    expect(t.svc.heldReason()).toBeNull();
    const s = await t.svc.check();
    expect(s.verdict.kind).toBe('needs-fix');
    expect(s.bypassed).toBe(false);
    expect(s.held).not.toBeNull();
    // Gagal lagi sesudahnya: snapshot lama tetap dipakai, pintasan tak hidup lagi.
    t.queue(new Error('gagal lagi'));
    expect((await t.svc.check()).held).not.toBeNull();
  });

  test('pintasan hilang dari status saat verdict bukan unavailable', async () => {
    const t = setup();
    t.queue(new Error('diblokir'));
    await t.svc.check();
    t.svc.bypass();
    t.setExpected(null);
    expect(t.svc.status().bypassed).toBe(false);
  });
});

describe('onChange', () => {
  test('hanya saat status berubah, bukan saat pembacaan hasilnya sama', async () => {
    const t = setup();
    t.queue(OK, OK, NEEDS_ADD);
    await t.svc.check();
    const afterFirst = t.events.length;
    expect(afterFirst).toBeGreaterThan(0);
    expect(t.events.at(-1)?.verdict.kind).toBe('ok');
    await t.svc.check();
    expect(t.events.length).toBe(afterFirst);
    await t.svc.check();
    expect(t.events.length).toBe(afterFirst + 1);
    expect(t.events.at(-1)?.verdict.kind).toBe('needs-fix');
  });

  test('berhenti mendengar setelah unsubscribe; pendengar yang melempar tak mengganggu', async () => {
    const t = setup();
    const received: NetworkStatus[] = [];
    const off = t.svc.onChange((s) => received.push(s));
    t.svc.onChange(() => {
      throw new Error('buruk');
    });
    t.queue(OK, NEEDS_ADD);
    await t.svc.check();
    const n = received.length;
    expect(n).toBeGreaterThan(0);
    off();
    await t.svc.check();
    expect(received.length).toBe(n);
  });
});

describe('planText', () => {
  test('terisi hanya saat ada tombol perbaikan, memuat angka dan peringatan UAC', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, OK);
    const s = await t.svc.check();
    expect(s.planText).toContain('10.3.1.50/24');
    expect(s.planText).toContain('Ethernet');
    expect(s.planText).toContain('Alamat lain tidak diubah');
    expect(s.planText).toContain('administrator');
    expect((await t.svc.check()).planText).toBeNull();
  });
});

describe('apply: DHCP (keputusan 34)', () => {
  const DHCP_SNAP = snap(eth([], { dhcp: true }));
  const DHCP_OWN = snap(eth([addr('10.3.1.50')], { dhcp: true }));
  const DHCP_INTERNET = snap(eth([], { dhcp: true, carriesDefaultRoute: true }));
  const MAC = 'AA-BB-CC-00-00-01';

  test('verdict dhcp dengan tombol: planText memuat akibatnya dan izin administrator', async () => {
    const t = setup();
    t.queue(DHCP_SNAP);
    const s = await t.svc.check();
    expect(s.verdict.kind).toBe('dhcp');
    expect(s.verdict.fix).toBe('disable-dhcp');
    expect(s.held).not.toBeNull();
    const text = s.planText ?? '';
    expect(text).toContain('DHCP');
    expect(text).toContain('10.3.1.50/24');
    expect(text).toContain('Ethernet');
    expect(text).toMatch(/gateway/i);
    expect(text).toMatch(/DNS/);
    expect(text).toContain('statis');
    expect(text).toContain('alamat lain tidak diubah');
    expect(text).toContain('administrator');
  });

  test('apply memetakan disable-dhcp ke mode dhcp-add; pembacaan SEGAR di awal, lalu dibaca ulang', async () => {
    const t = setup();
    t.queue(DHCP_SNAP, DHCP_SNAP, OK);
    await t.svc.check();
    const r = await t.svc.apply(req('disable-dhcp'));
    expect(t.readNetwork).toHaveBeenCalledTimes(3);
    expect(t.ping).toHaveBeenCalledWith('10.3.1.50');
    expect(t.applyIp).toHaveBeenCalledWith({
      ip: '10.3.1.50',
      prefixLength: 24,
      interfaceIndex: 12,
      mac: MAC,
      routerIp: '10.3.1.1',
      mode: 'dhcp-add',
    });
    expect(r.result).toEqual({ ok: true });
    expect(r.status.verdict.kind).toBe('ok');
  });

  test('I1: pembacaan segar menunjukkan adapter kini pembawa internet = stale, tanpa UAC dan tanpa ping', async () => {
    const t = setup();
    // Adapter sudah dipilih operator (MAC tersimpan), lalu pembacaan segar menunjukkan ia kini pembawa internet.
    t.queue(DHCP_SNAP, DHCP_INTERNET);
    await t.svc.setAdapter(MAC);
    const r = await t.svc.apply(req('disable-dhcp'));
    expect(r.result).toEqual({ ok: false, reason: 'not-needed' });
    expect(t.applyIp).not.toHaveBeenCalled();
    expect(t.ping).not.toHaveBeenCalled();
    // Status yang dikembalikan adalah yang SEGAR: tombol hilang.
    expect(r.status.verdict.kind).toBe('dhcp');
    expect(r.status.verdict.fix).toBeNull();
  });

  test('I1: pembacaan segar menunjukkan verdict lain (kabel dicabut) = ditolak tanpa menjalankan apa pun', async () => {
    const t = setup();
    t.queue(DHCP_SNAP, snap(eth([], { dhcp: true, status: 'disconnected' })));
    await t.svc.check();
    const r = await t.svc.apply(req('disable-dhcp'));
    expect(r.result.ok).toBe(false);
    expect(t.applyIp).not.toHaveBeenCalled();
    expect(r.status.verdict.kind).toBe('cable');
  });

  test('I1: pembacaan segar gagal = tidak dijalankan (tak dapat memastikan), stale', async () => {
    const t = setup();
    t.queue(DHCP_SNAP, new Error('powershell mati'));
    await t.svc.check();
    const r = await t.svc.apply(req('disable-dhcp'));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
  });

  test('I2: operator mengonfirmasi add tetapi keadaan kini dhcp = stale tanpa UAC', async () => {
    const t = setup();
    // Tombol lama (add) masih terbuka di UI, sementara adapter sudah terbaca ber-DHCP.
    t.queue(DHCP_SNAP, DHCP_SNAP);
    await t.svc.check();
    const r = await t.svc.apply(req('add'));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
    expect(r.status.verdict.fix).toBe('disable-dhcp');
  });

  test('I2: konfirmasi disable-dhcp tetapi verdict segar hanya add = stale', async () => {
    const t = setup();
    t.queue(DHCP_SNAP, NEEDS_ADD);
    await t.svc.check();
    const r = await t.svc.apply(req('disable-dhcp'));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
  });

  test('I2: mode lain membandingkan dengan verdict saat ini (add dikonfirmasi, fix-prefix kini berlaku = stale)', async () => {
    const t = setup();
    t.queue(snap(eth([addr('10.3.1.50', { prefixLength: 16 })])));
    await t.svc.check();
    const r = await t.svc.apply(req('add'));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
  });

  test('pra-ping bundel IP berlaku di mode dhcp-add: dijawab = conflict tanpa applyIp', async () => {
    const t = setup();
    t.queue(DHCP_SNAP, DHCP_SNAP, DHCP_SNAP);
    await t.svc.check();
    t.ping.mockResolvedValueOnce(true);
    const r = await t.svc.apply(req('disable-dhcp'));
    expect(t.applyIp).not.toHaveBeenCalled();
    expect(r.result).toEqual({ ok: false, reason: 'conflict' });
    expect(r.status.verdict.kind).toBe('conflict');
    expect(r.status.verdict.fix).toBeNull();
    // Pemeriksaan manual membersihkan override.
    t.queue(DHCP_SNAP);
    expect((await t.svc.check()).verdict.kind).toBe('dhcp');
  });

  test('alamat bundel sudah ada di adapter itu (dari lease): tidak di-ping (komputer sendiri akan menjawab)', async () => {
    const t = setup();
    t.queue(DHCP_OWN, DHCP_OWN, OK);
    await t.svc.check();
    await t.svc.apply(req('disable-dhcp'));
    expect(t.ping).not.toHaveBeenCalled();
    expect(t.applyIp).toHaveBeenCalledWith(expect.objectContaining({ mode: 'dhcp-add' }));
  });

  test('adapter pembawa internet: fix null = not-needed, applyIp tak dipanggil, tanpa planText', async () => {
    const t = setup();
    // Satu-satunya adapter berkabel pembawa internet dipilih operator dulu (choose-adapter), lalu dinilai.
    t.queue(DHCP_INTERNET, DHCP_INTERNET, DHCP_INTERNET);
    await t.svc.check();
    const s = await t.svc.setAdapter(MAC);
    expect(s.verdict.kind).toBe('dhcp');
    expect(s.verdict.fix).toBeNull();
    expect(s.planText).toBeNull();
    const r = await t.svc.apply(req('disable-dhcp'));
    expect(r.result).toEqual({ ok: false, reason: 'not-needed' });
    expect(t.applyIp).not.toHaveBeenCalled();
    expect(t.ping).not.toHaveBeenCalled();
  });

  test('pintasan tidak melepas verdict dhcp', async () => {
    const t = setup();
    t.queue(DHCP_SNAP);
    await t.svc.check();
    const s = t.svc.bypass();
    expect(s.bypassed).toBe(false);
    expect(s.held).not.toBeNull();
  });

  test('dibatalkan: DHCP tetap dilaporkan sesuai pembacaan ulang', async () => {
    const t = setup();
    t.queue(DHCP_SNAP, DHCP_SNAP, DHCP_SNAP);
    await t.svc.check();
    t.applyIp.mockResolvedValueOnce({ ok: false, reason: 'cancelled' });
    const r = await t.svc.apply(req('disable-dhcp'));
    expect(r.result).toEqual({ ok: false, reason: 'cancelled' });
    expect(r.status.verdict.kind).toBe('dhcp');
  });

  test('M1: DHCP gagal dinyalakan kembali dilaporkan apa adanya (dhcp-not-restored)', async () => {
    const t = setup();
    t.queue(DHCP_SNAP, DHCP_SNAP, DHCP_SNAP);
    await t.svc.check();
    t.applyIp.mockResolvedValueOnce({ ok: false, reason: 'dhcp-not-restored' });
    const r = await t.svc.apply(req('disable-dhcp'));
    expect(r.result).toEqual({ ok: false, reason: 'dhcp-not-restored' });
  });
});

describe('apply: konfirmasi terikat ke adapter dan alamat (keputusan 36)', () => {
  const TWO = snap(eth([]), eth([], { mac: 'AA-BB-CC-00-00-02', name: 'Ethernet 2', index: 13 }));

  test('adapter berbeda dari yang dikonfirmasi = stale tanpa UAC dan tanpa ping', async () => {
    const t = setup();
    t.queue(NEEDS_ADD);
    await t.svc.check();
    const r = await t.svc.apply(req('add', { adapterMac: 'AA-BB-CC-00-00-02' }));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
    expect(t.ping).not.toHaveBeenCalled();
    expect(r.status.busy).toBe(false);
  });

  test('MAC huruf kecil atau bertitik dua dari klien tetap dianggap adapter yang sama', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, OK);
    await t.svc.check();
    const r = await t.svc.apply(req('add', { adapterMac: 'aa:bb:cc:00:00:01' }));
    expect(r.result).toEqual({ ok: true });
  });

  test('computerIp bundel berubah dari yang dikonfirmasi = stale tanpa UAC', async () => {
    const t = setup();
    t.queue(NEEDS_ADD);
    await t.svc.check();
    const r = await t.svc.apply(req('add', { computerIp: '10.9.0.50' }));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
  });

  test('keputusan 37: prefixLength berbeda dari yang dikonfirmasi = stale tanpa UAC dan tanpa ping', async () => {
    const t = setup();
    t.queue(NEEDS_ADD);
    await t.svc.check();
    const r = await t.svc.apply(req('add', { prefixLength: 16 }));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
    expect(t.ping).not.toHaveBeenCalled();
  });

  test('keputusan 37: bundel berganti /24 -> /16 dengan IP sama sesudah dikonfirmasi = stale', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, NEEDS_ADD);
    await t.svc.check();
    t.setExpected({ computerIp: '10.3.1.50', prefixLength: 16, routerIp: '10.3.1.1' });
    const r = await t.svc.apply(req('add'));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
  });

  test('keputusan 37: DHCP dengan prefixLength berbeda = stale setelah pembacaan segar, tanpa UAC', async () => {
    const t = setup();
    t.queue(snap(eth([], { dhcp: true })), snap(eth([], { dhcp: true })));
    await t.svc.check();
    const r = await t.svc.apply(req('disable-dhcp', { prefixLength: 16 }));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
    expect(t.ping).not.toHaveBeenCalled();
  });

  test('bundel berganti SESUDAH dikonfirmasi: expected() baru berbeda = stale', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, NEEDS_ADD);
    await t.svc.check();
    t.setExpected({ computerIp: '10.9.0.50', prefixLength: 24, routerIp: '10.9.0.1' });
    const r = await t.svc.apply(req('add'));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
  });

  test('adapter terpilih berganti (setAdapter) sesudah dikonfirmasi = stale', async () => {
    const t = setup();
    t.queue(TWO, TWO);
    await t.svc.check();
    await t.svc.setAdapter('AA-BB-CC-00-00-02');
    const r = await t.svc.apply(req('add', { adapterMac: 'AA-BB-CC-00-00-01' }));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
  });

  test('DHCP: adapter berbeda dari yang dikonfirmasi = stale setelah pembacaan segar, tanpa UAC', async () => {
    const t = setup();
    t.queue(snap(eth([], { dhcp: true })), snap(eth([], { dhcp: true })));
    await t.svc.check();
    const r = await t.svc.apply(req('disable-dhcp', { adapterMac: 'AA-BB-CC-00-00-02' }));
    expect(r.result).toEqual({ ok: false, reason: 'stale' });
    expect(t.applyIp).not.toHaveBeenCalled();
    expect(t.ping).not.toHaveBeenCalled();
  });
});

describe('apply: galat tak terduga tidak meninggalkan layanan busy', () => {
  test('expected() melempar di awal apply (mode add): hasil failed, busy kembali false, apply berikutnya jalan', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, OK);
    await t.svc.check();
    t.failExpected(1);
    const r = await t.svc.apply(req('add'));
    expect(r.result).toEqual({ ok: false, reason: 'failed' });
    expect(r.status.busy).toBe(false);
    expect(t.svc.status().busy).toBe(false);
    expect(t.applyIp).not.toHaveBeenCalled();
    const next = await t.svc.apply(req('add'));
    expect(next.result).toEqual({ ok: true });
  });

  test('expected() melempar di jalur pembacaan segar DHCP: tidak ada UAC, tidak busy selamanya', async () => {
    const t = setup();
    t.queue(snap(eth([], { dhcp: true })), snap(eth([], { dhcp: true })), OK);
    await t.svc.check();
    t.failExpected(1);
    const r = await t.svc.apply(req('disable-dhcp'));
    expect(r.result).toEqual({ ok: false, reason: 'failed' });
    expect(r.status.busy).toBe(false);
    expect(t.applyIp).not.toHaveBeenCalled();
    const next = await t.svc.apply(req('disable-dhcp'));
    expect(next.result).toEqual({ ok: true });
  });
});

describe('start/stop', () => {
  test('start() sesudah stop() tidak menyalakan timer lagi', async () => {
    const t = setup({ periodMs: 1000 });
    t.queue(OK, OK, OK);
    t.svc.start();
    await vi.advanceTimersByTimeAsync(0);
    t.svc.stop();
    t.svc.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.readNetwork).toHaveBeenCalledTimes(1);
  });

  test('start() dua kali hanya satu timer dan satu pembacaan awal', async () => {
    const t = setup({ periodMs: 1000 });
    t.queue(OK, OK, OK, OK);
    t.svc.start();
    t.svc.start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.readNetwork).toHaveBeenCalledTimes(3);
    t.svc.stop();
  });
});

describe('pembacaan ulang gagal setelah apply', () => {
  test('verdict tetap yang terakhir diketahui (needs-fix); pintasan tidak muncul', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, new Error('powershell mati'));
    await t.svc.check();
    const r = await t.svc.apply(req('add'));
    expect(r.result).toEqual({ ok: true });
    expect(r.status.verdict.kind).toBe('needs-fix');
    expect(r.status.held).not.toBeNull();
    expect(r.status.bypassed).toBe(false);
    // Pintasan hanya untuk unavailable; di sini tak berpengaruh.
    expect(t.svc.bypass().held).not.toBeNull();
  });

  test('pembacaan ulang sukses menggantikan snapshot lama', async () => {
    const t = setup();
    t.queue(NEEDS_ADD, OK);
    await t.svc.check();
    const r = await t.svc.apply(req('add'));
    expect(r.status.verdict.kind).toBe('ok');
  });
});

describe('adapter', () => {
  test('adapter terpilih yang tersambung; alamat bundel didahulukan', async () => {
    const h = setup();
    expect(h.svc.adapter()).toBeNull();
    h.queue(snap(eth([addr('169.254.1.2'), addr('10.3.1.50')])));
    await h.svc.check();
    expect(h.svc.adapter()).toEqual({ mac: 'AA-BB-CC-00-00-01', index: 12, ip: '10.3.1.50' });
  });

  test('tanpa alamat bundel yang siap = alamat preferred pertama', async () => {
    const h = setup();
    h.queue(snap(eth([addr('10.3.1.50', { state: 'tentative' }), addr('169.254.1.2')])));
    await h.svc.check();
    expect(h.svc.adapter()?.ip).toBe('169.254.1.2');
  });

  test('putus, tanpa IPv4, atau perlu memilih = null', async () => {
    const second = eth([addr('10.9.0.2')], { mac: 'AA-BB-CC-00-00-02', index: 13 });
    for (const snapshot of [
      snap(eth([addr('10.3.1.50')], { status: 'disconnected' })),
      snap(eth()),
      snap(eth([addr('10.9.0.1')]), second),
    ]) {
      const h = setup();
      h.queue(snapshot);
      await h.svc.check();
      expect(h.svc.adapter()).toBeNull();
    }
  });
});
