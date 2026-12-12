import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RouterDiff, RouterInventory } from '@countrylock/router';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import { writeRouterBackup } from './router-backup';

const EMPTY_INVENTORY: RouterInventory = {
  bridges: [],
  addresses: [],
  pools: [],
  dhcpServers: [],
  dhcpNetworks: [],
  nat: [],
};

const CLEAN_DIFF: RouterDiff = {
  bridges: [],
  addresses: [],
  dhcpServers: [],
  dhcpNetworks: [],
  nat: [],
  orphanPools: [],
  clean: true,
};

/** Fixture dengan isi nyata (bukan larik kosong semua), supaya tes round-trip menguji serialisasi sungguhan. */
const NON_EMPTY_INVENTORY: RouterInventory = {
  bridges: [{ id: '*1', name: 'BridgeAll', disabled: false }],
  addresses: [
    { id: '*2', address: '192.168.88.1/24', bridge: 'BridgeAll', disabled: false, dynamic: false },
  ],
  pools: [{ id: '*3', name: 'BridgeAll-pool', ranges: '192.168.88.10-192.168.88.254' }],
  dhcpServers: [
    { id: '*4', name: 'dhcp1', bridge: 'BridgeAll', pool: 'BridgeAll-pool', leaseTime: '1d' },
  ],
  dhcpNetworks: [{ id: '*5', network: '192.168.88.0/24', gateway: '192.168.88.1' }],
  nat: [
    {
      id: '*6',
      kind: 'src-nat',
      dstAddress: '0.0.0.0/0',
      outInterface: 'ether1',
      toAddresses: '192.168.88.0/24',
      disabled: false,
    },
  ],
};

const NON_EMPTY_DIFF: RouterDiff = {
  bridges: [
    {
      kind: 'matches',
      key: 'BridgeAll',
      desired: { name: 'BridgeAll', disabled: false },
      actual: { name: 'BridgeAll', disabled: false },
      actualId: '*1',
    },
  ],
  addresses: [],
  dhcpServers: [],
  dhcpNetworks: [],
  nat: [],
  orphanPools: [],
  clean: true,
};

describe('writeRouterBackup', () => {
  let userDataDir: string;

  beforeEach(() => {
    userDataDir = mkdtempSync(join(tmpdir(), 'qc-router-backup-'));
  });

  afterEach(() => {
    removeTempDirSync(userDataDir);
  });

  test('writes userData/router-backups/<identity>/<iso>.json containing actual+diff+metadata', async () => {
    const { path } = await writeRouterBackup({
      userDataDir,
      routerIdentity: 'AA:BB:CC:DD:EE:FF',
      actual: NON_EMPTY_INVENTORY,
      diff: NON_EMPTY_DIFF,
      operator: 'operator@example.com',
      at: '2026-12-11T10:20:30.123Z',
    });

    // Resolve berarti berkas sudah di disk (rename atomik sudah selesai) -- ini urutan yang dibutuhkan pemanggil
    // (cadangan WAJIB selesai sebelum applyPlan dipanggil, lihat §5.3 spek).
    expect(existsSync(path)).toBe(true);
    expect(path).toBe(
      join(userDataDir, 'router-backups', 'AA-BB-CC-DD-EE-FF', '2026-12-11T10-20-30.123Z.json'),
    );

    const body = JSON.parse(readFileSync(path, 'utf8'));
    expect(body).toEqual({
      actual: NON_EMPTY_INVENTORY,
      diff: NON_EMPTY_DIFF,
      operator: 'operator@example.com',
      at: '2026-12-11T10:20:30.123Z',
    });
  });

  test('sanitizes router identity and timestamp separately, keeping folder per identity and file per timestamp', async () => {
    const first = await writeRouterBackup({
      userDataDir,
      routerIdentity: 'AA:BB:CC:DD:EE:FF',
      actual: EMPTY_INVENTORY,
      diff: CLEAN_DIFF,
      operator: 'a@example.com',
      at: '2026-12-11T10:20:30.000Z',
    });
    const second = await writeRouterBackup({
      userDataDir,
      routerIdentity: 'AA:BB:CC:DD:EE:FF',
      actual: EMPTY_INVENTORY,
      diff: CLEAN_DIFF,
      operator: 'b@example.com',
      at: '2026-12-11T10:25:00.000Z',
    });

    // Identitas yang sama -> folder yang sama; timestamp berbeda -> berkas berbeda di dalamnya (riwayat kumulatif,
    // tak saling menimpa).
    expect(first.path).not.toBe(second.path);
    const identityDir = join(userDataDir, 'router-backups', 'AA-BB-CC-DD-EE-FF');
    expect(readdirSync(identityDir).sort()).toEqual(
      ['2026-12-11T10-20-30.000Z.json', '2026-12-11T10-25-00.000Z.json'].sort(),
    );
  });

  test('does not leave a stray temp file behind after a successful write', async () => {
    const { path } = await writeRouterBackup({
      userDataDir,
      routerIdentity: 'router-serial-123',
      actual: EMPTY_INVENTORY,
      diff: CLEAN_DIFF,
      operator: 'operator@example.com',
      at: '2026-12-11T00:00:00.000Z',
    });

    const dirEntries = readdirSync(join(userDataDir, 'router-backups', 'router-serial-123'));
    expect(dirEntries).toEqual(['2026-12-11T00-00-00.000Z.json']);
    expect(path.endsWith('.tmp')).toBe(false);
  });

  test('creates the identity folder when it does not exist yet', async () => {
    expect(existsSync(join(userDataDir, 'router-backups'))).toBe(false);

    await writeRouterBackup({
      userDataDir,
      routerIdentity: 'fresh-router',
      actual: EMPTY_INVENTORY,
      diff: CLEAN_DIFF,
      operator: 'operator@example.com',
      at: '2026-12-11T00:00:00.000Z',
    });

    expect(existsSync(join(userDataDir, 'router-backups', 'fresh-router'))).toBe(true);
  });

  test('rejects a router identity that sanitizes to a dots-only path segment, writing nothing', async () => {
    await expect(
      writeRouterBackup({
        userDataDir,
        routerIdentity: '..',
        actual: EMPTY_INVENTORY,
        diff: CLEAN_DIFF,
        operator: 'operator@example.com',
        at: '2026-12-11T00:00:00.000Z',
      }),
    ).rejects.toThrow();

    // Tanpa jalan keluar dari `router-backups/`: tak ada apa pun yang tertulis di `userDataDir` itu sendiri.
    expect(existsSync(join(userDataDir, 'router-backups'))).toBe(false);
    expect(readdirSync(userDataDir)).toEqual([]);
  });

  test('rejects an empty router identity, writing nothing', async () => {
    await expect(
      writeRouterBackup({
        userDataDir,
        routerIdentity: '',
        actual: EMPTY_INVENTORY,
        diff: CLEAN_DIFF,
        operator: 'operator@example.com',
        at: '2026-12-11T00:00:00.000Z',
      }),
    ).rejects.toThrow();

    expect(existsSync(join(userDataDir, 'router-backups'))).toBe(false);
    expect(readdirSync(userDataDir)).toEqual([]);
  });

  test('cleans up the temp file (without touching the already-written destination) when the write fails partway through', async () => {
    const dir = join(userDataDir, 'router-backups', 'router-serial-456');
    mkdirSync(dir, { recursive: true });
    // Pra-buat TUJUAN sebagai FOLDER (bukan berkas), supaya `rename(temp, path)` gagal -- menirukan galat tengah
    // jalan tanpa memalsukan `node:fs/promises`.
    mkdirSync(join(dir, '2026-12-11T00-00-00.000Z.json'));

    await expect(
      writeRouterBackup({
        userDataDir,
        routerIdentity: 'router-serial-456',
        actual: EMPTY_INVENTORY,
        diff: CLEAN_DIFF,
        operator: 'operator@example.com',
        at: '2026-12-11T00:00:00.000Z',
      }),
    ).rejects.toThrow();

    // Folder tujuan (pra-dibuat) tetap satu-satunya entri -- tanpa berkas `.tmp` yatim di sampingnya.
    const dirEntries = readdirSync(dir);
    expect(dirEntries).toEqual(['2026-12-11T00-00-00.000Z.json']);
  });
});
