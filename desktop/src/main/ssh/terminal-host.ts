// Pemilik satu-satunya sesi terminal (spek 2026-12-30): membuka sasaran lain menutup yang lama, dan inject pada
// perangkat itu memutusnya. Sasaran menjadi alamat + kredensial di `terminal-target.ts`.

import type {
  TerminalOpenRequest,
  TerminalReason,
  TerminalStatusDto,
  TerminalTarget,
} from '@countrylock/bridge-contract';
import { openTerminalSession, type TerminalSession } from './terminal-session';
import type { ResolvedTerminalTarget } from './terminal-target';

export interface TerminalHostDeps {
  resolve(target: TerminalTarget): Promise<ResolvedTerminalTarget | null>;
  /** Perangkat sasaran sedang di-inject. Router tidak pernah ditahan. */
  blocked(target: TerminalTarget): boolean;
  emitData(id: string, data: Uint8Array): void;
  emitStatus(status: TerminalStatusDto): void;
  /** Untuk tes. */
  open?: typeof openTerminalSession;
}

export interface TerminalHost {
  open(request: TerminalOpenRequest): void;
  write(id: string, data: string): void;
  resize(id: string, cols: number, rows: number): void;
  close(id: string): void;
  /** Ada sesi (juga yang masih menyambung)? */
  isOpen(): boolean;
  /** Menutup sesi (juga yang masih menyambung) bila sasarannya cocok. `silent`: jendela penerima sudah hancur. */
  closeWhere(match: (target: TerminalTarget) => boolean, silent?: boolean): void;
  /** Inject mulai pada perangkat sasaran: sesinya diputus. */
  refreshBlocked(): void;
  /** Perangkat Multi sasaran kini beralamat lain: sesinya diputus (`null` = tak ada di snapshot, dibiarkan). */
  checkIp(ipOf: (mac: string) => string | null): void;
}

interface Current {
  id: string;
  target: TerminalTarget;
  cols: number;
  rows: number;
  host: string | null;
  session: TerminalSession | null;
  abort: AbortController;
}

export function createTerminalHost(deps: TerminalHostDeps): TerminalHost {
  const openSession = deps.open ?? openTerminalSession;
  let current: Current | null = null;

  function finish(mine: Current, reason: TerminalReason, silent = false): void {
    if (current !== mine) return;
    current = null;
    mine.abort.abort();
    mine.session?.close();
    if (!silent) deps.emitStatus({ id: mine.id, state: 'closed', reason });
  }

  async function connect(mine: Current): Promise<void> {
    if (deps.blocked(mine.target)) return finish(mine, 'blocked');
    const resolved = await deps.resolve(mine.target);
    if (current !== mine) return;
    if (resolved === null) return finish(mine, 'unavailable');
    mine.host = resolved.host;
    for (const attempt of resolved.attempts) {
      // Dinilai ulang sesudah tiap `await`: inject bisa mulai selagi login berjalan.
      if (deps.blocked(mine.target)) return finish(mine, 'blocked');
      const size = { cols: mine.cols, rows: mine.rows };
      const result = await openSession({
        host: resolved.host,
        ...(resolved.port === undefined ? {} : { port: resolved.port }),
        username: attempt.username,
        password: attempt.password,
        keepalive: resolved.keepalive,
        ...size,
        signal: mine.abort.signal,
        onData: (data) => {
          if (current === mine) deps.emitData(mine.id, data);
        },
        onEnd: () => finish(mine, 'ended'),
      });
      if (current !== mine) {
        if (result.ok) result.session.close();
        return;
      }
      if (!result.ok) {
        if (result.reason === 'auth-failed') continue;
        return finish(mine, result.reason);
      }
      mine.session = result.session;
      if (deps.blocked(mine.target)) return finish(mine, 'blocked');
      if (mine.cols !== size.cols || mine.rows !== size.rows) {
        result.session.resize(mine.cols, mine.rows);
      }
      resolved.accepted(attempt);
      deps.emitStatus({ id: mine.id, state: 'connected' });
      return;
    }
    finish(mine, 'auth-failed');
  }

  return {
    open({ id, target, cols, rows }) {
      if (current) finish(current, 'closed');
      const mine: Current = {
        id,
        target,
        cols,
        rows,
        host: null,
        session: null,
        abort: new AbortController(),
      };
      current = mine;
      deps.emitStatus({ id, state: 'connecting' });
      // Galat tak terduga tak boleh meninggalkan sesi "menyambung" selamanya.
      connect(mine).catch(() => finish(mine, 'unavailable'));
    },
    write(id, data) {
      if (current?.id === id) current.session?.write(data);
    },
    resize(id, cols, rows) {
      if (current?.id !== id) return;
      current.cols = cols;
      current.rows = rows;
      current.session?.resize(cols, rows);
    },
    isOpen: () => current !== null,
    close(id) {
      if (current?.id === id) finish(current, 'closed');
    },
    closeWhere(match, silent) {
      if (current && match(current.target)) finish(current, 'closed', silent);
    },
    refreshBlocked() {
      if (current && deps.blocked(current.target)) finish(current, 'blocked');
    },
    checkIp(ipOf) {
      if (current?.target.kind !== 'multi' || current.host === null) return;
      const ip = ipOf(current.target.mac);
      if (ip !== null && ip !== current.host) finish(current, 'closed');
    },
  };
}
