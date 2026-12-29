// Data perangkat Multi yang diingat antar sesi (keputusan pemilik 2026-12-28), dikunci MAC. Tanpa sandi (baris log sudah
// disamarkan mesin), jadi disimpan polos.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DeviceMemory, RememberedDevice } from '@countrylock/multi/engine';

export const DEVICES_MAX = 200;

const isLines = (value: unknown): boolean =>
  Array.isArray(value) && value.every((line) => typeof line === 'string');

const isEntry = (value: unknown): value is RememberedDevice => {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    ['mac', 'model', 'serial', 'country'].every((key) => typeof v[key] === 'string') &&
    isLines(v.log) &&
    isLines(v.sshLog)
  );
};

export function createRememberedDevices(file: string): DeviceMemory {
  const entries = new Map<string, RememberedDevice>();
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    // Hanya enam field yang dikenal yang diambil; properti lain di berkas dibuang.
    if (Array.isArray(parsed))
      for (const { mac, model, serial, country, log, sshLog } of parsed.filter(isEntry))
        entries.set(mac, { mac, model, serial, country, log, sshLog });
  } catch {
    // Berkas tak ada atau rusak: anggap kosong.
  }
  return {
    get: (mac) => entries.get(mac),
    save(devices) {
      let changed = false;
      for (const device of devices) {
        if (JSON.stringify(entries.get(device.mac)) === JSON.stringify(device)) continue;
        // Dipindah ke belakang: yang terdepan dibuang lebih dulu saat penuh.
        entries.delete(device.mac);
        entries.set(device.mac, device);
        changed = true;
      }
      if (!changed) return;
      for (const mac of entries.keys()) {
        if (entries.size <= DEVICES_MAX) break;
        entries.delete(mac);
      }
      // shortcut: menulis ulang seluruh berkas secara sinkron; pecah atau tunda bila daftar 200 terasa lambat.
      try {
        mkdirSync(dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        writeFileSync(temp, JSON.stringify([...entries.values()]), 'utf8');
        renameSync(temp, file);
      } catch {
        // Gagal tulis: data tetap ada di memori sampai aplikasi ditutup.
      }
    },
  };
}
