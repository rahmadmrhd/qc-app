/** Identitas aplikasi yang dipakai dialog "Tentang aplikasi" dan footer halaman login. */
export const APP_CREATOR = 'Rahmad Maulana';

/** Versi dan build server yang sedang berjalan (`/api/ping`). */
export async function loadServerInfo(): Promise<{ version: string; build: string }> {
  const response = await fetch('/api/ping', { cache: 'no-store' });
  if (!response.ok) throw new Error('ping gagal');
  const body = (await response.json()) as { version?: unknown; build?: unknown };
  return {
    version: typeof body.version === 'string' ? body.version : '',
    build: typeof body.build === 'string' ? body.build : '',
  };
}
