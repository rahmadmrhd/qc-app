import { BUILD_ID_HEADER, isBuildId } from '@shared/build-id';
import { isDesktop } from '@/lib/platform';
import { raiseBuildChanged } from './client-outdated';

/**
 * Dipanggil `api()` untuk tiap respons: id build server (`X-QC-Build`) beda dari id bundel ini = ada versi web baru, jadi
 * langsung diunduh diam-diam dan dipakai saat aman. Aplikasi desktop memperbarui UI lewat manifest (bukan service worker), jadi dilewati;
 * tanpa id bundel (tes, dev) atau header tak sah juga diabaikan.
 */
export function observeServerBuild(headers: Headers | undefined): void {
  if (typeof __QC_BUILD_ID__ === 'undefined' || isDesktop()) return;
  const serverId = headers?.get(BUILD_ID_HEADER);
  if (isBuildId(serverId) && serverId !== __QC_BUILD_ID__) raiseBuildChanged();
}
