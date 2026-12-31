// Pengirim antrean hasil inject susulan (spek 2026-12-31 bagian B): satu putaran pada satu waktu, galat diam.
import { QueryClientContext } from '@tanstack/react-query';
import { useContext, useEffect } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api/api-error';
import { getSession, onSessionChange } from '@/modules/auth/session';
import { serialKeys } from '@/modules/serial/keys';
import {
  dropQueuedInject,
  markInjectRejected,
  onInjectQueued,
  purgeWaitingInjects,
  queuedInjects,
} from './lib/inject-queue';

export const INJECT_SEND_INTERVAL_MS = 5 * 60_000;

export function useInjectSender(): void {
  // Opsional: runtime juga dirender tanpa QueryClient (tes).
  const client = useContext(QueryClientContext);
  useEffect(() => {
    let alive = true;
    let running = false;
    let again = false;
    const round = async () => {
      let recorded = false;
      try {
        await send(() => {
          recorded = true;
        });
      } finally {
        // Sekali per putaran, juga bila putaran berhenti di tengah.
        if (recorded) void client?.invalidateQueries({ queryKey: serialKeys.all });
      }
    };
    const send = async (onRecorded: () => void) => {
      purgeWaitingInjects(Date.now());
      for (const [serial, inject, recorder] of queuedInjects()) {
        if (!alive || !getSession().authenticated || !navigator.onLine) return;
        try {
          const { recorded } = await api('serials.updateInject', {
            serial,
            inject,
            ...(recorder ? { recorder } : {}),
          });
          dropQueuedInject(serial, inject.at);
          if (recorded) onRecorded();
        } catch (error) {
          const code = error instanceof ApiError ? error.code : null;
          // Ditolak untuk serial ini saja = lanjut; server atau sesi tak tersedia = berhenti.
          if (code === 'UNAVAILABLE' || code === 'UNAUTHENTICATED') return;
          // Dibuang hanya sesudah server menolak datanya: hasil dari komputer yang lama mati atau offline tetap
          // dikirim dulu, dan galat server atau versi tidak membuang apa pun.
          const rejected = code === 'NOT_FOUND' || code === 'FORBIDDEN' || code === 'VALIDATION';
          if (!rejected || markInjectRejected(serial, inject.at, Date.now()) === 'kept') continue;
          toast.warning('Hasil inject ditolak server lebih dari 7 hari, dibuang', {
            description: `SN ${serial}`,
            duration: 10_000,
            closeButton: true,
          });
        }
      }
    };
    const flush = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          await round();
        } while (again && alive);
      } finally {
        running = false;
      }
    };
    const trigger = () => void flush();
    trigger();
    const offQueued = onInjectQueued(trigger);
    const offSession = onSessionChange(trigger);
    window.addEventListener('online', trigger);
    const timer = setInterval(trigger, INJECT_SEND_INTERVAL_MS);
    return () => {
      alive = false;
      offQueued();
      offSession();
      window.removeEventListener('online', trigger);
      clearInterval(timer);
    };
  }, [client]);
}
