// Terminal SSH di panel bawah (jembatan v29). Satu sesi pada satu waktu; alamat dan sandi ada di proses utama.
// Terminal xterm dan elemennya milik hook ini (tingkat halaman), bukan milik panel: panel dapat dilepas-pasang
// (disembunyikan, ganti rentang) tanpa kehilangan isi atau sesi.

import { TERMINAL_BRIDGE_VERSION, TERMINAL_WRITE_MAX } from '@countrylock/bridge-channels';
import type { QcBridge, TerminalReason, TerminalTarget } from '@countrylock/bridge-contract';
import type { Brand } from '@countrylock/script-template';
import { useCallback, useEffect, useRef, useState } from 'react';
import { newUuid } from '@/lib/uuid';
import type { Xterm } from './lib/terminal-xterm';
import type { CredentialPrompt } from './use-country-lock';

export interface TerminalSpec {
  target: TerminalTarget;
  label: string;
  /** Sasaran perangkat: bahan dialog kredensial bila semua login ditolak. */
  device?: { brand: Brand; host: string; username: string };
}

export interface TerminalSessionState {
  id: string;
  spec: TerminalSpec;
  state: 'connecting' | 'connected' | 'closed';
  reason?: TerminalReason | undefined;
}

export function supportsTerminal(bridge: QcBridge): boolean {
  return bridge.version >= TERMINAL_BRIDGE_VERSION && bridge.terminal !== undefined;
}

/** Potongan `write` sebesar batas kontrak, tanpa membelah pasangan surrogate. */
export function writeChunks(data: string, max = TERMINAL_WRITE_MAX): string[] {
  const chunks: string[] = [];
  for (let from = 0; from < data.length; ) {
    let to = from + max;
    const last = data.charCodeAt(to - 1);
    if (to < data.length && last >= 0xd800 && last <= 0xdbff) to -= 1;
    chunks.push(data.slice(from, to));
    from = to;
  }
  return chunks;
}

export function useTerminal(bridge: QcBridge) {
  const supported = supportsTerminal(bridge);
  const api = supported ? bridge.terminal : undefined;
  const [session, setSession] = useState<TerminalSessionState | null>(null);
  const [prompt, setPrompt] = useState<CredentialPrompt | null>(null);
  /** Cermin `session` untuk pendengar: harus sudah berisi id baru sebelum `open` dipanggil. */
  const current = useRef<TerminalSessionState | null>(null);
  const xterm = useRef<Xterm | null>(null);
  const started = useRef('');
  /** Nomor uji kredensial yang berjalan (0 = tak ada); hasil uji yang sudah dibatalkan diabaikan. */
  const testing = useRef(0);
  const tries = useRef(0);
  const [element] = useState(() => {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    // Ketikan di terminal tak boleh sampai ke pintasan halaman (Ctrl+Enter, Ctrl+B, palet, Escape).
    host.addEventListener('keydown', (event) => event.stopPropagation());
    return host;
  });

  const put = useCallback((next: TerminalSessionState | null) => {
    current.current = next;
    setSession(next);
  }, []);

  /** Fokus ke terminal, kecuali operator sudah pindah mengetik di isian lain (ketikan + Enter masuk shell). */
  const focusIfFree = useCallback(() => {
    const active = document.activeElement;
    if (
      active &&
      !element.contains(active) &&
      active.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
    ) {
      return;
    }
    xterm.current?.term.focus();
  }, [element]);

  /** Panel hanya `refit` saat terlihat: elemen tersembunyi tak punya ukuran. */
  const refit = useCallback(() => {
    if (element.clientWidth > 0 && element.clientHeight > 0) xterm.current?.fit.fit();
  }, [element]);

  useEffect(() => {
    if (!api) return;
    const offData = api.onData((event) => {
      if (event.id === current.current?.id) xterm.current?.term.write(event.data);
    });
    const offStatus = api.onStatus((status) => {
      const now = current.current;
      if (status.id !== now?.id) return;
      put({ ...now, state: status.state, reason: status.reason });
      if (status.state === 'connected') focusIfFree();
      if (status.reason === 'auth-failed' && now.spec.device) {
        setPrompt({
          key: now.id,
          username: now.spec.device.username,
          password: '',
          reason: `Login ${now.spec.label} ditolak. Isi username dan password perangkat ini.`,
        });
      }
    });
    return () => {
      offData();
      offStatus();
      const id = current.current?.id;
      if (id) void api.close(id);
      current.current = null;
      started.current = '';
      xterm.current?.term.dispose();
      xterm.current = null;
      element.replaceChildren();
    };
  }, [api, element, put, focusIfFree]);

  const open = useCallback(
    (spec: TerminalSpec) => {
      setPrompt(null);
      testing.current = 0;
      put({ id: newUuid(), spec, state: 'connecting' });
    },
    [put],
  );

  /** Dipanggil panel: pasang elemen, muat xterm, lalu mulai sesi yang belum dimulai. */
  const attach = useCallback(
    async (container: HTMLElement) => {
      container.append(element);
      const id = current.current?.id;
      if (!api || !id) return;
      try {
        const { createXterm } = await import('./lib/terminal-xterm');
        if (current.current?.id !== id) return;
        if (!xterm.current) {
          const created = createXterm();
          created.term.open(element);
          created.term.onData((data) => {
            const now = current.current;
            if (now?.state !== 'connected') return;
            for (const chunk of writeChunks(data)) void api.write(now.id, chunk);
          });
          created.term.onResize(({ cols, rows }) => {
            const now = current.current;
            if (now && now.state !== 'closed') void api.resize(now.id, cols, rows);
          });
          xterm.current = created;
        }
        refit();
        if (started.current === id) return;
        const { term } = xterm.current;
        term.reset();
        // Diputuskan selagi xterm masih dimuat: sesi tidak pernah dimulai.
        const now = current.current;
        if (!now || now.state === 'closed') return;
        started.current = id;
        focusIfFree();
        await api.open({ id, target: now.spec.target, cols: term.cols, rows: term.rows });
      } catch {
        const now = current.current;
        if (now?.id === id && now.state !== 'closed')
          put({ ...now, state: 'closed', reason: 'unavailable' });
      }
    },
    [api, element, put, refit, focusIfFree],
  );

  const close = () => {
    const now = current.current;
    if (!api || !now) return;
    // `open` belum terkirim: tak ada yang ditutup di proses utama, cukup tandai di sini.
    if (started.current !== now.id) put({ ...now, state: 'closed', reason: 'closed' });
    else void api.close(now.id);
  };

  return {
    supported,
    session,
    prompt,
    open,
    attach,
    refit,
    disconnect: close,
    reconnect() {
      if (current.current) open(current.current.spec);
    },
    /** Mode berganti: sesi ditutup dan dilupakan. */
    end() {
      testing.current = 0;
      close();
      setPrompt(null);
      put(null);
    },
    submitCredentials(username: string, password: string) {
      const now = current.current;
      const device = now?.spec.device;
      if (!now || !device || !prompt || testing.current) return;
      if (password === '') {
        setPrompt({ ...prompt, username, reason: 'Password wajib diisi.' });
        return;
      }
      tries.current += 1;
      const attempt = tries.current;
      testing.current = attempt;
      void bridge.credentials
        .tryDevice({ brand: device.brand, host: device.host, username, password })
        .catch(() => ({ ok: false as const, error: 'UNAVAILABLE' as const }))
        .then((result) => {
          // Dibatalkan, ditutup, atau diganti sasaran lain.
          if (testing.current !== attempt || current.current?.id !== now.id) return;
          testing.current = 0;
          if (result.ok) return open(now.spec);
          const reason =
            result.error === 'PERMISSION_DENIED'
              ? 'Login ditolak. Periksa username dan password.'
              : 'Perangkat tidak menjawab. Coba lagi.';
          setPrompt((p) => (p ? { ...p, username, password, reason } : p));
        });
    },
    dismissCredentials() {
      testing.current = 0;
      setPrompt(null);
    },
  };
}

export type UseTerminal = ReturnType<typeof useTerminal>;
