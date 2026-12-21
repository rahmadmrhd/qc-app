/**
 * Penanda build web: id acak per `bun run build` (web/vite.config.ts) ditanam di bundel (`__QC_BUILD_ID__`) dan ditulis ke
 * `build-id.txt` di keluaran build. Server menyajikannya di header `X-QC-Build` pada setiap respons `/api/v1/*`; klien yang
 * mendapati nilai berbeda dari id bundelnya tahu ada versi web baru tanpa menunggu pemeriksaan berkala service worker.
 */
export const BUILD_ID_HEADER = 'X-QC-Build';
export const BUILD_ID_FILE = 'build-id.txt';
const BUILD_ID_PATTERN = /^[a-z0-9]{8,32}$/;

export function isBuildId(value: unknown): value is string {
  return typeof value === 'string' && BUILD_ID_PATTERN.test(value);
}
