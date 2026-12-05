import type { Brand } from '@countrylock/script-template';
import { describe, expect, test } from 'vitest';
import {
  isMarkerLine,
  isTargetGoneOutput,
  judgeLine,
  type LineEnd,
  type LineVerdict,
} from './exec-outcome';

const exit = (code: number | null, signal: string | null = null): LineEnd => ({
  kind: 'exit',
  code,
  signal,
});
const CLOSED: LineEnd = { kind: 'closed' };
const DEAD: LineEnd = { kind: 'keepalive-dead' };
const TIMEOUT: LineEnd = { kind: 'timeout' };

type Row = [Brand, string, LineEnd, boolean, LineVerdict];

const TABLE: Row[] = [
  // Mikrotik (spek 2026-12-05 §5.3): hanya penanda yang berarti sukses; kode keluar diabaikan.
  ['mikrotik', 'exit 0 + penanda', exit(0), true, 'ok'],
  ['mikrotik', 'exit 1 + penanda', exit(1), true, 'ok'],
  ['mikrotik', 'sinyal + penanda', exit(null, 'SIGTERM'), true, 'ok'],
  ['mikrotik', 'tutup tanpa exit + penanda', CLOSED, true, 'ok'],
  ['mikrotik', 'keepalive mati + penanda', DEAD, true, 'ok'],
  ['mikrotik', 'batas waktu + penanda', TIMEOUT, true, 'ok'],
  // Perintah RouterOS yang gagal pun dapat berkode 0 (§3.1): tanpa penanda = gagal, apa pun kodenya.
  ['mikrotik', 'exit 0 tanpa penanda', exit(0), false, 'failed'],
  ['mikrotik', 'exit 1 tanpa penanda', exit(1), false, 'failed'],
  ['mikrotik', 'sinyal tanpa penanda', exit(null, 'SIGTERM'), false, 'dropped'],
  ['mikrotik', 'exit tanpa kode maupun sinyal', exit(null), false, 'dropped'],
  ['mikrotik', 'tutup tanpa exit', CLOSED, false, 'dropped'],
  ['mikrotik', 'keepalive mati', DEAD, false, 'dropped'],
  ['mikrotik', 'batas waktu', TIMEOUT, false, 'timeout'],
  // Ubiquiti: hanya kode keluar; penanda diabaikan.
  ['ubiquiti', 'exit 0', exit(0), false, 'ok'],
  ['ubiquiti', 'exit 1', exit(1), false, 'failed'],
  ['ubiquiti', 'exit 127', exit(127), false, 'failed'],
  ['ubiquiti', 'exit 1 + penanda', exit(1), true, 'failed'],
  ['ubiquiti', 'sinyal', exit(null, 'SIGTERM'), false, 'dropped'],
  ['ubiquiti', 'kode 0 bersinyal', exit(0, 'SIGHUP'), false, 'dropped'],
  ['ubiquiti', 'exit tanpa kode maupun sinyal', exit(null), false, 'dropped'],
  ['ubiquiti', 'tutup tanpa exit', CLOSED, false, 'dropped'],
  ['ubiquiti', 'tutup tanpa exit + penanda', CLOSED, true, 'dropped'],
  ['ubiquiti', 'keepalive mati', DEAD, false, 'dropped'],
  ['ubiquiti', 'batas waktu', TIMEOUT, false, 'timeout'],
  ['ubiquiti', 'batas waktu + penanda', TIMEOUT, true, 'timeout'],
];

describe('judgeLine', () => {
  test.each(TABLE)('%s: %s', (driver, _label, end, markerSeen, verdict) => {
    expect(judgeLine({ driver, end, markerSeen })).toBe(verdict);
  });
});

describe('isMarkerLine', () => {
  const token = '__QC_INJECT_0a1b2c3d__';

  test('baris yang sesudah di-trim sama persis dengan token', () => {
    expect(isMarkerLine(token, token)).toBe(true);
    expect(isMarkerLine(`  ${token} `, token)).toBe(true);
    expect(isMarkerLine(`${token}\r`, token)).toBe(true);
  });

  // Perangkat menggemakan perintah di dalam teks galat: token ada, tetapi bukan sebagai baris sendiri.
  test('token di dalam teks lain bukan penanda', () => {
    expect(isMarkerLine(`syntax error (line 1 column 7) ... :put "${token}"`, token)).toBe(false);
    expect(isMarkerLine(`"${token}"`, token)).toBe(false);
    expect(isMarkerLine(`${token} x`, token)).toBe(false);
  });

  test('token lain atau baris kosong bukan penanda', () => {
    expect(isMarkerLine('__QC_INJECT_ffffffff__', token)).toBe(false);
    expect(isMarkerLine('', token)).toBe(false);
  });
});

const GONE =
  'failure: closing connection: <peer disconnected> 192.168.88.1:22 (7) (/system/ssh-exec; line 1)';

describe('isTargetGoneOutput', () => {
  test.each([
    GONE,
    `\r\n${GONE}\r\n\r\n`,
    'failure: closing connection: <peer disconnected> 10.0.0.7:2222 (7)',
    'failure: closing connection: <peer disconnected> 10.0.0.7:22',
  ])('diterima: %j', (output) => {
    expect(isTargetGoneOutput(output)).toBe(true);
  });

  test.each([
    '',
    'failure: closing connection: <connection failed> 192.168.88.1:22 (7)',
    'failure: closing connection: <peer disconnected>',
    `x ${GONE}`,
    `${GONE} dan lainnya`,
    `${GONE}\nfailure: lain`,
    `status: x\n${GONE}`,
  ])('ditolak: %j', (output) => {
    expect(isTargetGoneOutput(output)).toBe(false);
  });
});

describe('judgeLine: baris reboot target', () => {
  const judge = (end: LineEnd, rebootOutput?: string, driver: Brand = 'mikrotik') =>
    judgeLine({
      driver,
      end,
      markerSeen: false,
      ...(rebootOutput === undefined ? {} : { rebootOutput }),
    });

  test('selesai dengan keluaran target terputus = ok, apa pun kodenya', () => {
    expect([judge(exit(1), GONE), judge(exit(0), GONE)]).toEqual(['ok', 'ok']);
  });

  test('tanpa keluaran itu, atau bukan baris reboot = failed', () => {
    expect([judge(exit(1), 'failure: lain'), judge(exit(1))]).toEqual(['failed', 'failed']);
  });

  test('exec yang tidak selesai sendiri tidak diselamatkan oleh keluarannya', () => {
    expect([judge(CLOSED, GONE), judge(TIMEOUT, GONE), judge(exit(null, 'SIGTERM'), GONE)]).toEqual(
      ['dropped', 'timeout', 'dropped'],
    );
  });

  test('Ubiquiti tidak mengenal baris reboot target', () => {
    expect(judge(exit(1), GONE, 'ubiquiti')).toBe('failed');
  });
});
