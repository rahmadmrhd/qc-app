import type { ClSettings } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { fileQueryOptions, filesQueryOptions } from '../queries';
import { readServerSettings } from './server-settings';

/** Versi `settings.json` yang dibaca: dasar `baseSeq` + `If-Match` saat menyimpan. */
export interface SettingsBase {
  seq: number;
  updatedAt: string;
}

/** `refetch` memuat ulang daftar dan berkas; `false` bila gagal (data lama tetap dipakai). */
export type SettingsDocument = { refetch: () => Promise<boolean> } & (
  | { status: 'loading' | 'missing' | 'legacy' | 'broken' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; settings: ClSettings; base: SettingsBase }
);

/** `settings.json` yang siap disunting per profil; keadaan lain diarahkan ke halaman Pengaturan oleh pemanggil. */
export function useSettingsDocument(): SettingsDocument {
  const list = useQuery(filesQueryOptions());
  const entry = list.data?.find((file) => file.role === 'settings' && !file.removed);
  const detail = useQuery({ ...fileQueryOptions(entry?.id ?? ''), enabled: entry !== undefined });
  const refetch = async () => {
    const results = await Promise.all([
      list.refetch(),
      ...(entry === undefined ? [] : [detail.refetch()]),
    ]);
    return results.every((result) => !result.isError);
  };
  // Galat muat ulang tidak membuang data yang sudah ada.
  if (list.data === undefined) {
    return list.isError
      ? { status: 'error', error: list.error, refetch }
      : { status: 'loading', refetch };
  }
  if (entry === undefined) return { status: 'missing', refetch };
  if (detail.data === undefined) {
    return detail.isError
      ? { status: 'error', error: detail.error, refetch }
      : { status: 'loading', refetch };
  }
  const file = detail.data;
  const parsed = file.text === null ? null : readServerSettings(file.text);
  if (parsed === null || parsed.kind === 'bad') return { status: 'broken', refetch };
  if (parsed.kind === 'legacy') return { status: 'legacy', refetch };
  return {
    status: 'ready',
    settings: parsed.settings,
    base: { seq: file.headRev, updatedAt: file.updatedAt },
    refetch,
  };
}
