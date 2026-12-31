// Akun yang membuat baris draft desktop. Sesi tampilan ada: `me` yang sedang dimuat. Server mati saat aplikasi dibuka
// (sesi tampilan kosong) sedangkan jembatan masih memegang akun: `me` tersimpan milik akun itu (memuat buktinya).

import type { QcBridge } from '@countrylock/bridge-contract';
import { QueryClient, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { queryClient } from '@/app/query-client';
import { restoreQueryCache } from '@/app/query-persist';
import { meQueryKey, meQueryOptions } from '@/modules/auth/queries';
import { getSession } from '@/modules/auth/session';
import type { RowRecorder } from '@/modules/serial/lib/draft';

function savedMe(owner: string) {
  const saved = new QueryClient();
  restoreQueryCache(saved, owner);
  return saved.getQueryData(meQueryOptions().queryKey);
}

export function useRowRecorder(bridge: QcBridge): () => RowRecorder | null {
  // Klien global: runtime Country Lock hidup di root, di luar halaman mana pun.
  const me = useQuery(
    { ...meQueryOptions(), queryKey: meQueryKey, enabled: getSession().authenticated },
    queryClient,
  ).data;
  const bridgeEmail = useRef<string | null>(null);
  useEffect(() => {
    let heard = false;
    const off = bridge.auth.onChange((status) => {
      heard = true;
      bridgeEmail.current = status.email;
    });
    void bridge.auth
      .status()
      .then((status) => {
        if (!heard) bridgeEmail.current = status.email;
      })
      .catch(() => undefined);
    return off;
  }, [bridge]);
  return useCallback(() => {
    const { authenticated, email } = getSession();
    const owner = authenticated ? email : bridgeEmail.current;
    if (!owner) return null;
    const who = authenticated ? me : savedMe(owner);
    if (!who?.recorder || who.email !== owner) return null;
    return { name: who.name, email: who.email, proof: who.recorder };
  }, [me]);
}
