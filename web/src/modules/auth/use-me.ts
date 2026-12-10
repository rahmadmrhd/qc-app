import type { MeDto } from '@shared/contract';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { meQueryOptions } from './queries';

export function useMe(): MeDto {
  return useSuspenseQuery(meQueryOptions()).data;
}

/**
 * Seperti `useMe()`, tetapi TIDAK melempar error saat belum ada sesi (`data` `undefined`) — dipakai komponen yang
 * boleh dirender tanpa login (mis. `RecordPage` di dalam dialog Country Lock, keputusan pemilik 2026-12-10: catat
 * draft lokal tak perlu login, hanya Simpan ke server yang tetap mensyaratkannya). Pemanggil DI DALAM `_app` (rute
 * yang route guard-nya sudah menjamin sesi ada) tak terpengaruh: query sudah hangat di cache, jadi `data` langsung
 * terisi tanpa jeda tambahan — perilakunya sama dengan `useMe()` untuk jalur itu.
 */
export function useMaybeMe(): MeDto | undefined {
  return useQuery(meQueryOptions()).data;
}
