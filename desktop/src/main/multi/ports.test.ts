import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCredentialStore } from '@countrylock/credentials/pool';
import { createMultiEngine } from '@countrylock/multi/engine';
import { createFakePorts } from '@countrylock/multi/fakes';
import { LEASE_COMMAND } from '@countrylock/multi/lease';
import type { InjectedEvent } from '@countrylock/multi/types';
import type { ClSettings } from '@shared/countrylock-bundle';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type FakeSshServer, startFakeSshServer } from '../../../test-support/fake-ssh-server';
import { activateBundle, defaultSettings, makeBundle } from '../../../test-support/make-bundle';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import { BundleError, createBundleSession, type LoadedBundle } from '../bundle/bundle-session';
import { createBundleStore } from '../bundle/bundle-store';
import { createRememberedCredentials } from '../device/remembered-credentials';
import type { InjectRunner } from '../inject-runner';
import { execCommands, type SshTarget } from '../ssh/exec';
import { openMultiEventStore } from '../store/multi-event-store';
import { createMultiPorts, type MultiPortsDeps } from './ports';

const SERVER_USER = 'admin';
const SERVER_PASSWORD = 'Srv#Pw!9-sentinel';
const DEVICE_PASSWORD = 'Dev#Pw-sentinel';

const LEASE_OUTPUT = [
  ' 0 D address=192.168.88.10 mac-address=58:d6:1f:0e:4e:fe status=bound',
  ' 1 D address=192.168.88.11 mac-address=58:D6:1F:0E:4E:FF status=bound',
  '',
].join('\r\n');

let tmp: string;
const servers: FakeSshServer[] = [];

/** Bundel aktif dengan kredensial router tertentu (router = `defaultSettings().router`, ip 192.168.88.2). */
function bundleWith(routerPassword: string, username = SERVER_USER): LoadedBundle {
  const dir = mkdtempSync(join(tmp, 'bundle-'));
  const store = createBundleStore(dir);
  const base = defaultSettings();
  const settings: ClSettings = {
    ...base,
    router: { ...base.router, username, password: routerPassword },
  };
  makeBundle(store, { settings });
  activateBundle(store, 1);
  return createBundleSession({ store, isBusy: () => false }).ensure();
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'qc-multi-ports-'));
});
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
  removeTempDirSync(tmp);
});

async function fakeRouter(execMap: Record<string, string>, commands: string[] = []) {
  const server = await startFakeSshServer({
    username: SERVER_USER,
    password: SERVER_PASSWORD,
    shell: 'routeros',
    execMap,
    onExec: (c) => commands.push(c),
  });
  servers.push(server);
  return server;
}

/** exec nyata yang dialihkan ke server SSH palsu; mencatat target yang diminta kode produksi. */
function execVia(server: FakeSshServer, targets: SshTarget[] = []): typeof execCommands {
  return (target, commands, opts) => {
    targets.push(target);
    return execCommands({ ...target, host: '127.0.0.1', port: server.port }, commands, opts);
  };
}

function setup(patch: Partial<MultiPortsDeps> = {}, withBundle = true) {
  const events = openMultiEventStore(join(tmp, 'draft.db'));
  const runner: InjectRunner = {
    run: vi.fn(async () => ({ ok: true, stage: 'completed' as const, message: 'Inject selesai' })),
  };
  const deps: MultiPortsDeps = {
    ensureBundle: () => {
      if (!withBundle) throw new BundleError('NO_BUNDLE');
      return bundleWith(SERVER_PASSWORD);
    },
    runner,
    events,
    ...patch,
  };
  return { ports: createMultiPorts(deps), events, runner, deps };
}

const event = (id: string): InjectedEvent => ({
  eventId: id,
  mac: '58:D6:1F:0E:4E:FE',
  serial: 'SN1',
  model: 'm',
  injectedAt: '2026-11-19T03:00:00.000Z',
  target: {
    itemId: 'i',
    itemLabel: 'I',
    buId: 'b',
    buLabel: 'B',
    locationId: 'l',
    locationLabel: 'L',
  },
});

describe('readLeases', () => {
  test('menjalankan perintah lease persis ke router dan mengembalikan IP + MAC ternormalisasi', async () => {
    const commands: string[] = [];
    const targets: SshTarget[] = [];
    const server = await fakeRouter({ [LEASE_COMMAND]: LEASE_OUTPUT }, commands);
    const { ports, events } = setup({ exec: execVia(server, targets) });
    expect(await ports.readLeases()).toEqual([
      { ip: '192.168.88.10', mac: '58:D6:1F:0E:4E:FE' },
      { ip: '192.168.88.11', mac: '58:D6:1F:0E:4E:FF' },
    ]);
    expect(commands).toEqual([LEASE_COMMAND]);
    // Host = settings.router.ip (BUKAN ipServer mode, yang berbeda), kredensial = settings.router.
    expect(defaultSettings().profiles[1]?.modes.multi.ipServer).not.toBe('192.168.88.2');
    expect(targets[0]).toMatchObject({
      host: '192.168.88.2',
      username: SERVER_USER,
      password: SERVER_PASSWORD,
    });
    events.close();
  });

  test('keluaran kosong = daftar kosong (bukan galat)', async () => {
    const server = await fakeRouter({ [LEASE_COMMAND]: '' });
    const { ports, events } = setup({ exec: execVia(server) });
    expect(await ports.readLeases()).toEqual([]);
    events.close();
  });

  test('server mati, kredensial salah, atau bundel belum ada/rusak = null', async () => {
    const server = await fakeRouter({ [LEASE_COMMAND]: LEASE_OUTPUT });
    const wrong = setup({
      exec: execVia(server),
      ensureBundle: () => bundleWith('salah'),
    });
    expect(await wrong.ports.readLeases()).toBeNull();
    wrong.events.close();

    await server.close();
    servers.splice(0);
    const down = setup({ exec: execVia(server) });
    expect(await down.ports.readLeases()).toBeNull();
    down.events.close();

    const none = setup({}, false);
    expect(await none.ports.readLeases()).toBeNull();
    none.events.close();

    const corrupt = setup({
      ensureBundle: () => {
        throw new BundleError('CORRUPT');
      },
    });
    expect(await corrupt.ports.readLeases()).toBeNull();
    corrupt.events.close();
  });

  test('port tidak lagi punya ensureBridgePorts (persiapan bridge dibuang sampai Fase 5)', () => {
    const { ports, events } = setup();
    expect('ensureBridgePorts' in ports).toBe(false);
    events.close();
  });
});

describe('ping dan readInfo', () => {
  test('ping memakai pingOnce 1000 ms; readInfo memetakan hasil dan galat ke bentuk port', async () => {
    const ping = vi.fn(async () => ({ ok: true, kind: 'success' as const }));
    const read = vi.fn(async () => ({
      ok: true as const,
      info: { model: 'NS', serial: 'SN9', country: 'ID' },
    }));
    const { ports, events } = setup({ ping, readDeviceInfo: read });
    expect(await ports.ping('192.168.88.10')).toBe(true);
    expect(ping).toHaveBeenCalledWith('192.168.88.10', 1000);
    const cred = { username: 'ubnt', password: DEVICE_PASSWORD };
    expect(await ports.readInfo('192.168.88.10', cred, 'ubiquiti')).toEqual({
      ok: true,
      model: 'NS',
      serial: 'SN9',
      country: 'ID',
    });
    expect(read).toHaveBeenCalledWith('ubiquiti', {
      host: '192.168.88.10',
      username: 'ubnt',
      password: DEVICE_PASSWORD,
    });

    read.mockResolvedValueOnce({ ok: false as never, error: 'PERMISSION_DENIED' } as never);
    expect(await ports.readInfo('192.168.88.10', cred, 'ubiquiti')).toEqual({
      ok: false,
      error: 'PERMISSION_DENIED',
    });
    ping.mockResolvedValueOnce({ ok: false, kind: 'timeout' as never });
    expect(await ports.ping('192.168.88.10')).toBe(false);
    events.close();
  });
});

describe('inject', () => {
  test("memanggil runner mode 'multi' merk ubiquiti dan meneruskan signal serta progres", async () => {
    const { ports, runner, events } = setup();
    vi.mocked(runner.run).mockImplementationOnce(async (_input, _signal, onProgress) => {
      onProgress?.('baris progres');
      return { ok: false, stage: 'failed', message: 'Perangkat menolak kredensial' };
    });
    const controller = new AbortController();
    const progress: string[] = [];
    const result = await ports.inject(
      {
        id: 'inj-1',
        ip: '192.168.88.10',
        cred: { username: 'ubnt', password: DEVICE_PASSWORD },
        firmwareCode: 'WA',
        brand: 'ubiquiti',
      },
      controller.signal,
      (m) => progress.push(m),
    );
    expect(result).toEqual({ ok: false, stage: 'failed', message: 'Perangkat menolak kredensial' });
    expect(progress).toEqual(['baris progres']);
    expect(runner.run).toHaveBeenCalledWith(
      {
        id: 'inj-1',
        mode: 'multi',
        brand: 'ubiquiti',
        firmwareCode: 'WA',
        target: { ip: '192.168.88.10', username: 'ubnt', password: DEVICE_PASSWORD },
      },
      controller.signal,
      expect.any(Function),
    );
    events.close();
  });

  test('brandId Tipe diteruskan ke runner agar profil yang tepat dipakai tiap perangkat', async () => {
    const { ports, runner, events } = setup();
    await ports.inject(
      {
        id: 'inj-2',
        ip: '192.168.88.10',
        cred: { username: 'ubnt', password: DEVICE_PASSWORD },
        firmwareCode: 'WA',
        brandId: 'brand-ubiquiti-kedua',
        brand: 'ubiquiti',
      },
      new AbortController().signal,
      () => undefined,
    );
    expect(vi.mocked(runner.run).mock.calls.at(-1)?.[0]).toMatchObject({
      brand: 'ubiquiti',
      brandId: 'brand-ubiquiti-kedua',
    });
    events.close();
  });
});

describe('events, waktu, dan id', () => {
  test('events meneruskan ke store; newId cocok pola id peristiwa; sleep menghormati signal', async () => {
    const { ports, events } = setup();
    ports.events.add(event('e1'));
    expect(ports.events.list().map((e) => e.eventId)).toEqual(['e1']);
    ports.events.ack(['e1']);
    expect(ports.events.list()).toEqual([]);
    expect(ports.newId()).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(ports.newId()).not.toBe(ports.newId());
    expect(Math.abs(ports.now() - Date.now())).toBeLessThan(1000);

    const aborted = new AbortController();
    aborted.abort();
    await expect(ports.sleep(10_000, aborted.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    const later = new AbortController();
    const pending = ports.sleep(10_000, later.signal);
    later.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(ports.sleep(5, new AbortController().signal)).resolves.toBeUndefined();
    events.close();
  });
});

describe('kredensial yang diingat di Multi', () => {
  test('dicoba sesudah ditolak, dipakai inject, dan diingat di bawah serial perangkat', async () => {
    const ip = '10.0.0.2';
    const remembered = createRememberedCredentials(join(tmp, 'device-credentials.json'), null);
    remembered.add({ serial: 'SN-LAMA', host: ip, username: 'admin', password: DEVICE_PASSWORD });
    const fake = createFakePorts();
    const credentialStore = createCredentialStore(fake.ports.now);
    const real = setup({
      credentialStore,
      remembered,
      readDeviceInfo: async (_brand, target) =>
        target.password === DEVICE_PASSWORD
          ? { ok: true, info: { model: 'M', serial: 'SN-BARU', country: 'ID' } as never }
          : { ok: false, error: 'PERMISSION_DENIED' },
    });
    fake.state.leases = [{ ip, mac: 'AA:AA:AA:AA:AA:01' }];
    // Yang berhasil masuk antrean sebagai "Berhasil" + SN, bukan "Menunggu".
    await real.ports.readRemembered?.(ip, 'ubiquiti', () => true);
    expect(credentialStore.entries()).toMatchObject([
      { password: DEVICE_PASSWORD, state: 'success', successSerial: 'SN-BARU' },
    ]);
    credentialStore.clear();
    const engine = createMultiEngine({
      ...fake.ports,
      credentialStore,
      readInfo: real.ports.readInfo,
      readRemembered: real.ports.readRemembered,
    });
    engine.start({
      parallel: true,
      firmwareCode: 'XW',
      concurrency: 1,
      excludeIp: '',
      autoInject: true,
      target: {
        itemId: 'i',
        itemLabel: 'M',
        buId: 'b',
        buLabel: 'BU',
        locationId: 'l',
        locationLabel: 'L',
      },
      base: { username: 'ubnt', password: 'bawaan' },
    });
    await fake.advance(20_000);
    expect(fake.calls.inject[0]?.cred.password).toBe(DEVICE_PASSWORD);
    expect(remembered.forHost(ip).map((e) => e.serial)).toContain('SN-BARU');
    engine.stop();
    real.events.close();
  });
});
