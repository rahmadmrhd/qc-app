import { blankFactsCommand, parseBlankFacts, terminalExecute } from '@countrylock/router/blank';
import vectors from '@countrylock/router/mactelnet/vectors.json';
import { afterEach, describe, expect, test } from 'vitest';
import {
  FAKE_PC_MAC,
  FAKE_ROUTER_MAC,
  type FakeMacTelnet,
  type FakeMacTelnetOptions,
  startFakeMacTelnet,
} from '../../../test-support/fake-mactelnet';
import { type MacTelnetRequest, runMacTelnet } from './mactelnet-client';

const PASSWORD = 'label-SANDI-1';
/** `QC|…|END` utuh: versi, model, seri, mode, percobaan, 14 jumlah, bridge, alamat, antarmuka, user. */
const FACTS = [
  'QC',
  '7.22.2 (stable)',
  'RB850Gx2',
  'SERIAL123',
  'advanced',
  '0',
  ...Array<string>(13).fill('0'),
  '1',
  '',
  '',
  '',
  'admin',
  'END',
].join('|');

let server: FakeMacTelnet | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

/** Handle yang ditutup baru hilang dari daftar pada putaran loop berikutnya. */
const openSockets = async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  return process.getActiveResourcesInfo().filter((name) => name === 'UDPWrap').length;
};

async function run(options: FakeMacTelnetOptions = {}, request: Partial<MacTelnetRequest> = {}) {
  server = await startFakeMacTelnet({ password: PASSWORD, ...options });
  const before = await openSockets();
  const result = await runMacTelnet({
    bindAddress: '127.0.0.1',
    srcMac: FAKE_PC_MAC,
    dstMac: FAKE_ROUTER_MAC,
    user: 'admin',
    password: PASSWORD,
    command: ':put "halo"',
    expect: (output) => output.includes('JAWABAN'),
    target: { address: '127.0.0.1', port: server.port },
    // Longgar: EC-SRP5 dua sisi di satu proses bisa lewat 1 dtk saat mesin sibuk.
    timeoutMs: 15_000,
    ...request,
  });
  expect(await openSockets()).toBe(before);
  return { result, server };
}

const answer = () => 'JAWABAN';

describe('runMacTelnet', () => {
  test('login benar: perintah diterima tepat sekali, keluaran bersih dari ANSI', async () => {
    const { result, server } = await run({ respond: () => '\u001b[32mJAWABAN\u001b[0m' });
    expect(result).toEqual({ ok: true, output: expect.stringMatching(/^JAWABAN$/m) });
    expect(server.commands).toEqual([':put "halo"']);
    expect(server.userNames).toEqual(['admin+cte4098w512h']);
    await expect.poll(server.ends).toBe(1);
  });

  test('gema perintah saja tidak memenuhi expect fakta router', async () => {
    const { result, server } = await run(
      { echo: true, respond: () => '' },
      {
        command: blankFactsCommand(),
        expect: (output) => parseBlankFacts(output) !== null,
        timeoutMs: 5000,
      },
    );
    expect(result).toEqual({ ok: false, outcome: 'bad-response', sent: true });
    expect(server.commands).toHaveLength(1);
  });

  test('perintah terkirim tanpa ACK = sent; macet sebelum prompt tidak', async () => {
    const { result } = await run({ deafToInput: true }, { timeoutMs: 5000 });
    expect(result).toEqual({ ok: false, outcome: 'unreachable', sent: true });
  });

  test('perintah panjang dipecah di bawah MTU dan sampai utuh sekali', async () => {
    const command = terminalExecute(blankFactsCommand());
    expect(command.length).toBeGreaterThan(1472);
    const { result, server } = await run(
      { echo: true, respond: () => FACTS },
      { command, expect: (output) => parseBlankFacts(output) !== null },
    );
    expect(result.ok).toBe(true);
    expect(server.commands).toEqual([command]);
    expect(Math.max(...server.sizes)).toBeLessThanOrEqual(1472);
  });

  test('tanpa expect: sukses = perintah di-ACK', async () => {
    const { result, server } = await run({ respond: () => null }, { expect: undefined });
    expect(result.ok).toBe(true);
    expect(server.commands).toHaveLength(1);
  });

  test('sandi salah = auth-failed, tanpa perintah, tanpa teks router atau sandi', async () => {
    const { result, server } = await run({ password: 'lain' });
    expect(result).toEqual({ ok: false, outcome: 'auth-failed' });
    expect(server.inputs).toEqual([]);
    expect(JSON.stringify(result)).not.toMatch(/Login|SANDI/);
  });

  test('lisensi dijawab n dan ganti sandi dijawab Ctrl-C, sekali, sebelum perintah', async () => {
    const { result, server } = await run({
      license: true,
      changePassword: true,
      duplicate: true,
      respond: answer,
    });
    expect(result.ok).toBe(true);
    expect(server.inputs).toEqual(['n', '\x03', ':put "halo"\r']);
  });

  test('kirim ulang gabungan byte lama dan baru: yang baru tak hilang, tak ganda', async () => {
    const { result } = await run({ overlap: true, respond: answer }, { timeoutMs: 8000 });
    expect(result).toEqual({ ok: true, output: expect.stringMatching(/^JAWABAN$/m) });
  });

  // Login penuh butuh sekitar 20 datagram; tiap nomor hilang sekali (Start, ACK, perintah, ACK-nya, ...).
  test.each(Array.from({ length: 22 }, (_, i) => i + 1))(
    'datagram ke-%i hilang: tetap sukses, perintah sekali',
    async (n) => {
      const { result, server } = await run({ drop: [n], respond: answer });
      expect(result.ok).toBe(true);
      expect(server.commands).toEqual([':put "halo"']);
    },
  );

  test('server tak ada = unreachable dalam batas waktu', async () => {
    const started = Date.now();
    const { result } = await run(
      { drop: Array.from({ length: 100 }, (_, i) => i + 1) },
      { timeoutMs: 600 },
    );
    expect(result).toEqual({ ok: false, outcome: 'unreachable' });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test('diam sesudah login = unreachable', async () => {
    const { result, server } = await run({ silentAfterLogin: true }, { timeoutMs: 5000 });
    expect(result).toEqual({ ok: false, outcome: 'unreachable' });
    expect(server.logins()).toBe(1);
    expect(server.inputs).toEqual([]);
  });

  test('kunci server di luar kurva = bad-response, tanpa melempar', async () => {
    const serverKey = new Uint8Array(Buffer.from(vectors.notOnCurve, 'hex'));
    const { result } = await run({ serverKey });
    expect(result).toEqual({ ok: false, outcome: 'bad-response' });
  });

  test('expect yang melempar = bad-response', async () => {
    const { result } = await run(
      {},
      {
        expect: () => {
          throw new Error('rusak');
        },
      },
    );
    expect(result).toEqual({ ok: false, outcome: 'bad-response', sent: true });
  });

  test('alamat adapter tak dapat diikat = unreachable, soket ditutup', async () => {
    const { result, server } = await run({}, { bindAddress: '192.0.2.1' });
    expect(result).toEqual({ ok: false, outcome: 'unreachable' });
    expect(server.sizes).toEqual([]);
  });

  test('perintah berbaris ganda atau MAC rusak ditolak tanpa mengirim apa pun', async () => {
    const first = await run({}, { command: 'a\r/system reset-configuration' });
    expect(first.result).toEqual({ ok: false, outcome: 'bad-response' });
    expect(first.server.sizes).toEqual([]);
    await first.server.close();
    const second = await run({}, { dstMac: 'bukan-mac' });
    expect(second.result).toEqual({ ok: false, outcome: 'bad-response' });
    expect(second.server.sizes).toEqual([]);
  });
});
