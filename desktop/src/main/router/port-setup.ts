// Menambahkan port router tanpa alamat IP ke bridge komputer (keputusan pemilik 2026-12-27; spek router-kosong §MAC-Telnet).
// Tidak pernah otomatis: `inspect` hanya membaca, `add` memeriksa ulang dan hanya menulis bila keadaannya persis seperti
// yang dikonfirmasi operator. Penjaga yang sama diulang di dalam job router. Berhasil = terbaca lewat REST di alamat bundel.
// Hanya MAC-Telnet: REST link-local akan mengirim sandi router ke tetangga yang belum terbukti.

import type { RouterPortAddDto, RouterPortInspectDto } from '@countrylock/bridge-contract';
import { terminalExecute } from '@countrylock/router/blank';
import type { BlankCandidate } from '@countrylock/router/mndp';
import { parsePortFacts, portAddScript, portFactsCommand } from '@countrylock/router/port-add';
import type { runMacTelnet } from './mactelnet-client';
import { type ProbeRouterOptions, routerRequest } from './rest-client';

export interface PortSetupDeps {
  adapter(): { mac: string; ip: string } | null;
  discover(bindAddress: string, routerIp: string): Promise<BlankCandidate[] | null>;
  macTelnet: typeof runMacTelnet;
  /** Router menurut bundel aktif. */
  router(): { ip: string; username: string; password: string } | null;
  tryAcquire(): boolean;
  release(): void;
  /** Sisa opsi REST untuk tes. */
  connection?: Pick<ProbeRouterOptions, 'port' | 'fetchImpl' | 'timeoutMs'>;
  wait?(ms: number): Promise<void>;
}

export interface PortSetup {
  inspect(): Promise<RouterPortInspectDto>;
  add(confirmed: RouterPortAddDto['request']): Promise<RouterPortAddDto['result']>;
}

const VERIFY_TRIES = 6;
const VERIFY_GAP_MS = 2000;

export function createPortSetup(deps: PortSetupDeps): PortSetup {
  const wait = deps.wait ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));

  /** Membuka jalur ke router yang terdengar lewat port tanpa IP, lalu membaca faktanya. */
  async function read() {
    const router = deps.router();
    if (!router) return { ok: false as const, reason: 'no-bundle' as const };
    const adapter = deps.adapter();
    if (!adapter) return { ok: false as const, reason: 'no-adapter' as const };
    const found = await deps.discover(adapter.ip, router.ip);
    if (found === null) return { ok: false as const, reason: 'no-adapter' as const };
    const [candidate, ...others] = found;
    if (!candidate?.port) return { ok: false as const, reason: 'not-found' as const };
    if (others.length > 0) return { ok: false as const, reason: 'many' as const };
    const command = portFactsCommand(candidate.port, router.ip);
    if (command === null) return { ok: false as const, reason: 'not-found' as const };
    const talk = (line: string, expect?: (output: string) => boolean) =>
      deps.macTelnet({
        bindAddress: adapter.ip,
        srcMac: adapter.mac,
        dstMac: candidate.mac,
        user: router.username,
        password: router.password,
        command: line,
        expect,
      });
    const answer = await talk(command, (out) => parsePortFacts(out) !== null);
    if (!answer.ok) {
      return {
        ok: false as const,
        reason:
          answer.outcome === 'auth-failed'
            ? ('auth-failed' as const)
            : ('mactelnet-failed' as const),
      };
    }
    const facts = parsePortFacts(answer.output);
    if (!facts) return { ok: false as const, reason: 'mactelnet-failed' as const };
    if (facts.toBridge === null || !facts.ether) {
      return { ok: false as const, reason: 'not-router' as const };
    }
    return {
      ok: true as const,
      router,
      talk,
      port: candidate.port,
      facts: { ...facts, toBridge: facts.toBridge },
    };
  }

  /** `true` = REST di alamat bundel menyebut port itu anggota bridge tujuan. */
  async function verify(
    router: { ip: string; username: string; password: string },
    port: string,
    bridge: string,
  ): Promise<boolean> {
    const options: ProbeRouterOptions = {
      ...deps.connection,
      host: router.ip,
      username: router.username,
      password: router.password,
    };
    for (let i = 0; i < VERIFY_TRIES; i += 1) {
      const result = await routerRequest(options, '/rest/interface/bridge/port');
      if (
        result.ok &&
        Array.isArray(result.json) &&
        result.json.some((e) => e?.interface === port && e?.bridge === bridge)
      ) {
        return true;
      }
      await wait(VERIFY_GAP_MS);
    }
    return false;
  }

  /** Penulisan router saling mengecualikan dengan inject, sinkron, dan rotasi. */
  async function locked<T>(work: () => Promise<T>): Promise<T | { ok: false; reason: 'busy' }> {
    if (!deps.tryAcquire()) return { ok: false, reason: 'busy' };
    try {
      return await work();
    } finally {
      deps.release();
    }
  }

  return {
    inspect: () =>
      locked<RouterPortInspectDto>(async () => {
        const got = await read();
        if (!got.ok) return got;
        const { facts, port } = got;
        if (facts.conflicts.length > 0) {
          return { ok: false, reason: 'port-configured', port, conflicts: facts.conflicts };
        }
        return {
          ok: true,
          serial: facts.serial,
          port,
          toBridge: facts.toBridge,
          fromBridge: facts.fromBridge,
        };
      }),

    add: (confirmed) =>
      locked<RouterPortAddDto['result']>(async () => {
        const got = await read();
        if (!got.ok) return got;
        const { facts, port, router, talk } = got;
        if (
          facts.serial !== confirmed.serial ||
          port !== confirmed.port ||
          facts.toBridge !== confirmed.toBridge ||
          facts.fromBridge !== confirmed.fromBridge
        ) {
          return { ok: false, reason: 'changed' };
        }
        if (facts.conflicts.length > 0) return { ok: false, reason: 'port-configured' };
        if (facts.fromBridge === facts.toBridge) return { ok: true };
        const script = portAddScript({
          port,
          toBridge: facts.toBridge,
          fromBridge: facts.fromBridge,
          routerIp: router.ip,
        });
        if (script === null) return { ok: false, reason: 'write-failed' };
        const sent = await talk(terminalExecute(script));
        // Terkirim walau jawabannya hilang: hasil ditentukan pembacaan, bukan balasan.
        if (!sent.ok && !sent.sent) return { ok: false, reason: 'write-failed' };
        return (await verify(router, port, facts.toBridge))
          ? { ok: true }
          : { ok: false, reason: 'unverified' };
      }),
  };
}
