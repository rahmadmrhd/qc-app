import { describe, expect, test, vi } from 'vitest';
import { createPortSetup, type PortSetupDeps } from './port-setup';

const PASSWORD = 'sandi-router-rahasia';

function setup(
  options: { from?: string; conflicts?: number; verified?: boolean; sent?: boolean } = {},
) {
  const { from = '', conflicts = 0, verified = true, sent = true } = options;
  const commands: string[] = [];
  const release = vi.fn();
  const deps: PortSetupDeps = {
    adapter: () => ({ mac: 'AA:BB:CC:DD:EE:FF', ip: '192.168.88.10' }),
    discover: async () => [
      { key: 'k', mac: '11:22:33:44:55:66', board: 'b', version: '7', port: 'ether3', ipv6: null },
    ],
    macTelnet: async (req) => {
      commands.push(req.command);
      if (req.command.startsWith('/execute')) {
        return sent ? { ok: true, output: '' } : { ok: false, outcome: 'unreachable' };
      }
      return {
        ok: true,
        output: `QC|SN1|1|bridge|1|${from}|${conflicts}|0|0|0|0|0|END`,
      };
    },
    router: () => ({ ip: '192.168.88.1', username: 'admin', password: PASSWORD }),
    tryAcquire: () => true,
    release,
    connection: {
      fetchImpl: (async () =>
        new Response(JSON.stringify(verified ? [{ interface: 'ether3', bridge: 'bridge' }] : []), {
          status: 200,
        })) as typeof fetch,
    },
    wait: async () => undefined,
  };
  return { service: createPortSetup(deps), commands, release, deps };
}

const confirmed = { serial: 'SN1', port: 'ether3', toBridge: 'bridge', fromBridge: null };

describe('createPortSetup', () => {
  test('port di luar bridge: inspect hanya membaca, add menulis lalu diverifikasi', async () => {
    const { service, commands, release } = setup();
    expect(await service.inspect()).toEqual({ ok: true, ...confirmed });
    expect(commands.some((c) => c.startsWith('/execute'))).toBe(false);
    expect(await service.add(confirmed)).toEqual({ ok: true });
    expect(commands.filter((c) => c.startsWith('/execute'))).toHaveLength(1);
    expect(release).toHaveBeenCalledTimes(2);
  });

  test('ada konfigurasi menempel: ditolak tanpa menulis', async () => {
    const { service, commands } = setup({ conflicts: 1 });
    expect(await service.inspect()).toMatchObject({
      ok: false,
      reason: 'port-configured',
      conflicts: ['address'],
    });
    expect(await service.add(confirmed)).toEqual({ ok: false, reason: 'port-configured' });
    expect(commands.some((c) => c.startsWith('/execute'))).toBe(false);
  });

  test('anggota bridge lain dipindah; sudah di bridge komputer tidak menulis apa pun', async () => {
    const moved = setup({ from: 'lan2' });
    expect(await moved.service.add({ ...confirmed, fromBridge: 'lan2' })).toEqual({ ok: true });
    expect(moved.commands.at(-1)).toContain('remove [find where');
    const already = setup({ from: 'bridge' });
    expect(await already.service.add({ ...confirmed, fromBridge: 'bridge' })).toEqual({ ok: true });
    expect(already.commands.some((c) => c.startsWith('/execute'))).toBe(false);
  });

  test('konfirmasi basi ditolak; tak terbukti = unverified; sandi tak ada di hasil', async () => {
    const stale = setup();
    expect(await stale.service.add({ ...confirmed, serial: 'LAIN' })).toEqual({
      ok: false,
      reason: 'changed',
    });
    const unproven = setup({ verified: false });
    const result = await unproven.service.add(confirmed);
    expect(result).toEqual({ ok: false, reason: 'unverified' });
    expect(JSON.stringify(result)).not.toContain(PASSWORD);
    const lost = setup({ sent: false });
    expect(await lost.service.add(confirmed)).toEqual({ ok: false, reason: 'write-failed' });
  });

  test('router sedang ditulis jalur lain: ditolak tanpa menyambung', async () => {
    const { deps, commands } = setup();
    const service = createPortSetup({ ...deps, tryAcquire: () => false });
    expect(await service.add(confirmed)).toEqual({ ok: false, reason: 'busy' });
    expect(commands).toEqual([]);
  });
});
