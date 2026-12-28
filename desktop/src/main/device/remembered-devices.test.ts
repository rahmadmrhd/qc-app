import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeTempDirSync } from '../../../../server/test-support/safe-rm';
import { createRememberedDevices, DEVICES_MAX } from './remembered-devices';

const device = (mac: string) => ({
  mac,
  model: 'NanoStation',
  serial: 'SN1',
  country: 'ID',
  log: ['[10:00:00] Siap inject'],
  sshLog: [],
});

describe('data perangkat yang diingat', () => {
  const dirs: string[] = [];
  const file = () => {
    const dir = mkdtempSync(join(tmpdir(), 'qc-devices-'));
    dirs.push(dir);
    return join(dir, 'multi-devices.json');
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) removeTempDirSync(dir);
  });

  it('bertahan setelah dimuat ulang, paling banyak DEVICES_MAX', () => {
    const path = file();
    const memory = createRememberedDevices(path);
    memory.save(Array.from({ length: DEVICES_MAX + 1 }, (_, i) => device(`m${i}`)));
    const loaded = createRememberedDevices(path);
    expect(loaded.get('m0')).toBeUndefined();
    expect(loaded.get(`m${DEVICES_MAX}`)).toEqual(device(`m${DEVICES_MAX}`));
  });

  it('properti tak dikenal di berkas dibuang', () => {
    const path = file();
    writeFileSync(path, JSON.stringify([{ ...device('m0'), status: 'ready' }]), 'utf8');
    expect(createRememberedDevices(path).get('m0')).toEqual(device('m0'));
  });

  it('berkas rusak dianggap kosong', () => {
    const path = file();
    writeFileSync(path, '{', 'utf8');
    expect(createRememberedDevices(path).get('m0')).toBeUndefined();
  });
});
