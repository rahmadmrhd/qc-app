// Host + sesi terminal terhadap server SSH palsu: tidak ada perangkat nyata yang disentuh.

import { Socket } from 'node:net';
import type { TerminalStatusDto, TerminalTarget } from '@countrylock/bridge-contract';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { type FakeSshServer, startFakeSshServer } from '../../../test-support/fake-ssh-server';
import { createTerminalHost } from './terminal-host';

const PASSWORD = 'rahasia-uji';
const single: TerminalTarget = { kind: 'single', brandId: 'b1' };
const router: TerminalTarget = { kind: 'router' };
const servers: FakeSshServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function setup(passwords: string[] = [PASSWORD]) {
  const server = await startFakeSshServer({
    username: 'admin',
    password: PASSWORD,
    shell: 'routeros',
    interactiveShell: true,
  });
  servers.push(server);
  const statuses: TerminalStatusDto[] = [];
  const output = new Map<string, string>();
  const state = { blocked: false };
  const accepted = vi.fn();
  const host = createTerminalHost({
    resolve: async () => ({
      host: '127.0.0.1',
      port: server.port,
      keepalive: false,
      attempts: passwords.map((password, id) => ({ id, username: 'admin', password })),
      accepted,
    }),
    blocked: (target) => target.kind !== 'router' && state.blocked,
    emitData: (id, data) => output.set(id, (output.get(id) ?? '') + Buffer.from(data).toString()),
    emitStatus: (status) => statuses.push(status),
  });
  const open = (id: string, target: TerminalTarget = single) =>
    host.open({ id, target, cols: 90, rows: 30 });
  const last = (id: string) => statuses.filter((s) => s.id === id).at(-1);
  const until = (id: string, state_: TerminalStatusDto['state']) =>
    vi.waitFor(() => expect(last(id)?.state).toBe(state_), { timeout: 5_000 });
  return { server, host, statuses, output, state, accepted, open, last, until };
}

describe('terminal', () => {
  test('soket terminal memakai TCP keepalive (RouterOS tanpa keepalive SSH)', async () => {
    const keepalive = vi.spyOn(Socket.prototype, 'setKeepAlive');
    const t = await setup();
    t.open('k');
    await t.until('k', 'connected');
    expect(keepalive).toHaveBeenCalledWith(true, 10_000);
    keepalive.mockRestore();
  });

  test('data dua arah, pty xterm, ubah ukuran, dan exit menutup sesi', async () => {
    const t = await setup();
    t.open('a');
    await t.until('a', 'connected');
    expect(t.server.windowSizes[0]).toEqual({ cols: 90, rows: 30, term: 'xterm-256color' });
    await vi.waitFor(() => expect(t.output.get('a')).toContain('selamat datang'));
    t.host.write('a', 'halo');
    await vi.waitFor(() => expect(t.output.get('a')).toContain('halo'));
    t.host.resize('a', 120, 40);
    await vi.waitFor(() => expect(t.server.windowSizes.at(-1)).toEqual({ cols: 120, rows: 40 }));
    t.host.write('a', 'exit\r');
    await t.until('a', 'closed');
    expect(t.last('a')?.reason).toBe('ended');
  });

  test('kredensial berikutnya dicoba bila ditolak; semua ditolak = auth-failed tanpa sandi', async () => {
    const t = await setup(['salah-1', PASSWORD]);
    t.open('a');
    await t.until('a', 'connected');
    expect(t.accepted).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));

    const bad = await setup(['salah-1', 'salah-2']);
    bad.open('b');
    await bad.until('b', 'closed');
    expect(bad.last('b')?.reason).toBe('auth-failed');
    expect(JSON.stringify([t.statuses, bad.statuses, [...t.output]])).not.toMatch(
      /rahasia-uji|salah-/,
    );
  });

  test('perangkat memutus = ended, tulis sesudahnya diabaikan', async () => {
    const t = await setup();
    t.open('a');
    await t.until('a', 'connected');
    t.server.dropConnections();
    await t.until('a', 'closed');
    expect(t.last('a')?.reason).toBe('ended');
    expect(() => t.host.write('a', 'x')).not.toThrow();
  });

  test('sasaran lain mengganti sesi, juga yang masih menyambung', async () => {
    const t = await setup();
    t.open('a');
    t.open('b', router);
    await t.until('b', 'connected');
    expect(t.last('a')).toEqual({ id: 'a', state: 'closed', reason: 'closed' });
    await vi.waitFor(() => expect(t.server.openConnections()).toBe(1));
    expect(t.output.has('a')).toBe(false);
    t.open('c');
    await t.until('c', 'connected');
    expect(t.last('b')?.state).toBe('closed');
    await vi.waitFor(() => expect(t.server.openConnections()).toBe(1));
  });

  test('inject: tak bisa dibuka, memutus yang terbuka dan yang masih login; router tetap', async () => {
    const t = await setup();
    t.state.blocked = true;
    t.open('a');
    await t.until('a', 'closed');
    expect(t.last('a')?.reason).toBe('blocked');

    t.state.blocked = false;
    t.open('b');
    await t.until('b', 'connected');
    t.state.blocked = true;
    t.host.refreshBlocked();
    expect(t.last('b')?.reason).toBe('blocked');

    t.state.blocked = false;
    t.open('c');
    t.state.blocked = true;
    t.host.refreshBlocked();
    expect(t.last('c')?.reason).toBe('blocked');
    await vi.waitFor(() => expect(t.server.openConnections()).toBe(0));

    t.open('r', router);
    await t.until('r', 'connected');
    t.host.refreshBlocked();
    expect(t.last('r')?.state).toBe('connected');
  });

  test('closeWhere memilih sasaran dan checkIp memutus saat IP Multi berubah', async () => {
    const t = await setup();
    t.open('m', { kind: 'multi', mac: 'AA:BB:CC:DD:EE:FF' });
    await t.until('m', 'connected');
    t.host.closeWhere((target) => target.kind === 'router');
    t.host.checkIp(() => '127.0.0.1');
    t.host.checkIp(() => null);
    expect(t.last('m')?.state).toBe('connected');
    t.host.checkIp(() => '10.0.0.9');
    expect(t.last('m')?.state).toBe('closed');
  });
});
