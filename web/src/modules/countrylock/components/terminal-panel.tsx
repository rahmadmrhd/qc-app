// Isi tab Terminal panel bawah. Terminalnya sendiri milik `useTerminal`; di sini hanya tempat dan tombol.

import type { TerminalReason } from '@countrylock/bridge-contract';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import type { UseTerminal } from '../use-terminal';

const REASON_LABEL: Record<TerminalReason, string> = {
  closed: 'Terputus',
  ended: 'Sesi ditutup perangkat',
  'auth-failed': 'Login ditolak',
  unreachable: 'Tidak dapat tersambung',
  'login-prompt': 'Perangkat meminta isian login lain; selesaikan di perangkat',
  blocked: 'Perangkat sedang di-inject',
  unavailable: 'Sasaran tidak tersedia',
};

export function TerminalPanel({ terminal }: { terminal: UseTerminal }) {
  const { session, attach, refit } = terminal;
  const box = useRef<HTMLDivElement>(null);
  const id = session?.id;

  useEffect(() => {
    const container = box.current;
    if (!container || !id) return;
    void attach(container);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => refit());
    observer.observe(container);
    return () => observer.disconnect();
  }, [id, attach, refit]);

  if (!session) {
    return (
      <p className="p-3 text-sm text-muted-foreground">
        Belum ada sesi. Buka lewat tombol Terminal di info Router atau data perangkat.
      </p>
    );
  }
  const status =
    session.state === 'connecting'
      ? 'Menghubungkan…'
      : session.state === 'connected'
        ? 'Tersambung'
        : REASON_LABEL[session.reason ?? 'closed'];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1 text-sm">
        <span className="font-medium">{session.spec.label}</span>
        <span role="status" className="min-w-0 flex-1 truncate text-muted-foreground">
          {status}
        </span>
        {session.state === 'closed' ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="primary"
            onClick={terminal.reconnect}
          >
            Sambungkan lagi
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="primary"
            onClick={terminal.disconnect}
          >
            Putuskan
          </Button>
        )}
      </div>
      {/* Latar sama dengan xterm (hitam), agar sisa baris tidak tampak sebagai celah. */}
      <div ref={box} className="min-h-0 flex-1 overflow-hidden bg-[#000] p-1" />
    </div>
  );
}
