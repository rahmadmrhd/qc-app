import { beforeEach, expect, test } from 'vitest';
import {
  countryLabel,
  loadRecords,
  patchRecord,
  pickRecord,
  RECORDS_MAX,
  recordKey,
  SSH_MAX,
  saveRecords,
} from './device-records';

beforeEach(() => localStorage.clear());

const A = { interface: 'ether3', serial: 'AA:BB:CC:DD:EE:01' };
const B = { interface: 'ether3', serial: 'SN2' };
const C = { interface: 'ether4', serial: 'SN3' };

test('catatan terpisah per interface dan serial; MAC cocok dengan atau tanpa pemisah', () => {
  let records = patchRecord([], A, 1, () => ({ firmware: 'AC' }));
  records = patchRecord(records, B, 2, () => ({ firmware: 'XC' }));
  records = patchRecord(records, { ...A, serial: 'aabbccddee01' }, 3, () => ({ credential: 'x' }));
  expect(records).toHaveLength(2);
  expect(records[0]).toMatchObject({ firmware: 'AC', credential: 'x', updatedAt: 3 });
});

test('yang ditampilkan: perangkat terhubung, lalu yang terakhir di interface aktif, lalu yang terbaru', () => {
  let records = patchRecord([], A, 1, () => ({}));
  records = patchRecord(records, B, 2, () => ({}));
  records = patchRecord(records, C, 3, () => ({}));
  expect(pickRecord(records, recordKey('ether3', A.serial), 'ether4')?.serial).toBe(A.serial);
  expect(pickRecord(records, null, 'ether3')?.serial).toBe('SN2');
  expect(pickRecord(records, null, 'ether9')?.serial).toBe('SN3');
  expect(pickRecord([], null, '')).toBeNull();
});

test('jumlah catatan dan baris SSH dibatasi, yang terbaru dipertahankan', () => {
  const lines = Array.from({ length: SSH_MAX + 5 }, (_, at) => ({ at, text: 'x' }));
  let records = patchRecord([], A, 1, () => ({ ssh: lines }));
  expect(records[0]?.ssh).toHaveLength(SSH_MAX);
  expect(records[0]?.ssh.at(-1)?.at).toBe(SSH_MAX + 4);
  for (let i = 0; i < RECORDS_MAX + 3; i++) {
    records = patchRecord(records, { interface: 'e', serial: `S${i}` }, i, () => ({}));
  }
  expect(records).toHaveLength(RECORDS_MAX);
  expect(records[0]?.serial).toBe(`S${RECORDS_MAX + 2}`);
});

test('simpan dan muat ulang utuh; isi rusak dilewati tanpa melempar', () => {
  const records = patchRecord([], A, 5, () => ({
    address: '192.168.1.20',
    info: { model: 'M', serial: 'S', country: 'c' },
    last: {
      outcome: 'failed',
      at: 4,
      message: 'm',
      info: { model: 'M', serial: 'S', country: 'c' },
    },
    log: [{ at: 1, text: 'a' }],
    ssh: [{ at: 2, text: 'b' }],
  }));
  saveRecords(records);
  expect(loadRecords()).toEqual(records);
  localStorage.setItem(
    'qc.countrylock.devices',
    JSON.stringify([
      null,
      3,
      { serial: 'X' },
      { serial: 'Y', updatedAt: 1, log: 'x', last: { outcome: '?' } },
    ]),
  );
  expect(loadRecords()).toMatchObject([{ serial: 'Y', log: [], last: null }]);
  localStorage.setItem('qc.countrylock.devices', '{rusak');
  expect(loadRecords()).toEqual([]);
});

test('nama negara ditulis dengan huruf besar di awal kata', () => {
  expect(countryLabel('indonesia')).toBe('Indonesia');
  expect(countryLabel('united states')).toBe('United States');
  expect(countryLabel('')).toBe('');
});
