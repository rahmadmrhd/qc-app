import { expect, test } from 'vitest';
import type { InjectLastResult } from '../../use-country-lock';
import { deviceDataFromMulti, deviceDataFromSingle, deviceDataRows } from './device-data';

function rowValue(rows: ReturnType<typeof deviceDataRows>, label: string): string {
  return rows.find((row) => row.label === label)?.value ?? '(tidak ada)';
}

test('deviceDataRows: bidang string undefined/kosong menjadi "—", bukan "undefined"', () => {
  const rows = deviceDataRows({ address: '', status: '', inDraft: false });
  for (const row of rows) {
    if (row.label === 'Di draft') continue;
    expect(row.value).toBe('—');
    expect(row.value).not.toContain('undefined');
  }
});

test('deviceDataRows: bidang terisi tampil apa adanya', () => {
  const rows = deviceDataRows({
    address: '192.168.1.1',
    model: 'UniFi AP',
    serial: 'SN123',
    country: 'ID',
    firmware: '6.6.0',
    status: 'Siap',
    inDraft: true,
    lastActivity: '12:00:00',
    credentialSource: 'Default',
  });
  expect(rowValue(rows, 'Alamat')).toBe('192.168.1.1');
  expect(rowValue(rows, 'Model')).toBe('UniFi AP');
  expect(rowValue(rows, 'Serial')).toBe('SN123');
  expect(rowValue(rows, 'Negara')).toBe('ID');
  expect(rowValue(rows, 'Firmware')).toBe('6.6.0');
  expect(rowValue(rows, 'Status')).toBe('Siap');
  expect(rowValue(rows, 'Di draft')).toBe('Ya');
  expect(rowValue(rows, 'Aktivitas terakhir')).toBe('12:00:00');
  expect(rowValue(rows, 'Sumber kredensial')).toBe('Default');
});

test('deviceDataRows: "Di draft" selalu Ya/Tidak, tidak pernah "—"', () => {
  expect(rowValue(deviceDataRows({ address: 'x', status: 'x', inDraft: false }), 'Di draft')).toBe(
    'Tidak',
  );
  expect(rowValue(deviceDataRows({ address: 'x', status: 'x', inDraft: true }), 'Di draft')).toBe(
    'Ya',
  );
});

test('deviceDataFromMulti: perangkat Multi tanpa log/serial/negara terbaca → "—", bukan "undefined" (Review Focus 5)', () => {
  const rows = deviceDataFromMulti({
    mac: 'AA:BB',
    ip: '192.168.1.50',
    model: '',
    serial: '',
    status: 'waiting',
    credentialsExhausted: false,
  });
  expect(rowValue(rows, 'Alamat')).toBe('192.168.1.50');
  expect(rowValue(rows, 'Model')).toBe('—');
  expect(rowValue(rows, 'Serial')).toBe('—');
  expect(rowValue(rows, 'Negara')).toBe('—');
  expect(rowValue(rows, 'Firmware')).toBe('—');
  expect(rowValue(rows, 'Status')).toBe('waiting');
  expect(rowValue(rows, 'Di draft')).toBe('Tidak');
  expect(rowValue(rows, 'Sumber kredensial')).toBe('—');
  for (const row of rows) expect(row.value).not.toContain('undefined');
});

test('deviceDataFromMulti: credentialsExhausted=true menandai sumber kredensial "Ditolak"', () => {
  const rows = deviceDataFromMulti({
    mac: 'AA:BB',
    ip: '192.168.1.50',
    model: 'M',
    serial: 'S',
    status: 'queued',
    credentialsExhausted: true,
  });
  expect(rowValue(rows, 'Sumber kredensial')).toBe('Ditolak');
});

// Fix item 9 (putaran perbaikan review): `country`/`credentialSource` ADA di `MultiDeviceDto` snapshot engine
// Multi, hanya tak diteruskan sebelumnya — pemanggil sekarang meneruskannya bila tersedia.
test('deviceDataFromMulti: country dan credentialSource diteruskan bila diberikan (fix item 9)', () => {
  const rows = deviceDataFromMulti({
    mac: 'AA:BB',
    ip: '192.168.1.50',
    model: 'M',
    serial: 'S',
    status: 'Siap',
    credentialsExhausted: false,
    country: 'ID',
    credentialSource: 'Antrian #1',
  });
  expect(rowValue(rows, 'Negara')).toBe('ID');
  expect(rowValue(rows, 'Sumber kredensial')).toBe('Antrian #1');
});

test('deviceDataFromMulti: credentialsExhausted=true menang atas credentialSource diberikan (tetap "Ditolak")', () => {
  const rows = deviceDataFromMulti({
    mac: 'AA:BB',
    ip: '192.168.1.50',
    model: 'M',
    serial: 'S',
    status: 'Gagal',
    credentialsExhausted: true,
    credentialSource: 'Antrian #1',
  });
  expect(rowValue(rows, 'Sumber kredensial')).toBe('Ditolak');
});

test('deviceDataFromSingle: belum pernah terbaca (info null, last null) → semua "—"', () => {
  const rows = deviceDataFromSingle(null, null, '', false);
  expect(rowValue(rows, 'Model')).toBe('—');
  expect(rowValue(rows, 'Serial')).toBe('—');
  expect(rowValue(rows, 'Negara')).toBe('—');
  expect(rowValue(rows, 'Status')).toBe('—');
});

test('deviceDataFromSingle: info ping terbaca tanpa hasil inject → status "Terbaca" dan bidang dari info', () => {
  const rows = deviceDataFromSingle(
    { model: 'M1', serial: 'S1', country: 'ID' },
    null,
    '10.0.0.1',
    false,
  );
  expect(rowValue(rows, 'Alamat')).toBe('10.0.0.1');
  expect(rowValue(rows, 'Model')).toBe('M1');
  expect(rowValue(rows, 'Serial')).toBe('S1');
  expect(rowValue(rows, 'Negara')).toBe('ID');
  expect(rowValue(rows, 'Status')).toBe('Terbaca');
});

test('deviceDataFromSingle: hasil baca-ulang verifikasi (last.info) menang atas info ping terakhir', () => {
  const last: InjectLastResult = {
    outcome: 'success',
    at: Date.now(),
    message: '',
    device: { model: 'PING_MODEL', serial: 'PING_SN', country: 'XX', address: '10.0.0.1' },
    info: { model: 'VERIFIED_MODEL', serial: 'VERIFIED_SN', country: 'ID' },
  };
  const rows = deviceDataFromSingle(null, last, '10.0.0.1', true);
  expect(rowValue(rows, 'Model')).toBe('VERIFIED_MODEL');
  expect(rowValue(rows, 'Serial')).toBe('VERIFIED_SN');
  expect(rowValue(rows, 'Negara')).toBe('ID');
  expect(rowValue(rows, 'Status')).toBe('Berhasil');
  expect(rowValue(rows, 'Di draft')).toBe('Ya');
});

test('deviceDataFromSingle: hasil gagal tanpa info tetap menampilkan salinan device dan status "Gagal"', () => {
  const last: InjectLastResult = {
    outcome: 'failed',
    at: Date.now(),
    message: 'Kredensial ditolak',
    device: { model: 'M', serial: 'S', country: 'ID', address: '10.0.0.1' },
  };
  const rows = deviceDataFromSingle(null, last, '10.0.0.1', false);
  expect(rowValue(rows, 'Status')).toBe('Gagal');
  expect(rowValue(rows, 'Model')).toBe('M');
});
