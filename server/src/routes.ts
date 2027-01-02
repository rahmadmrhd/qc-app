import type { RouteTable } from '@server/core/router';
import { accessRoutes } from '@server/modules/access/routes';
import { activityRoutes } from '@server/modules/activity/routes';
import { arrivalRoutes } from '@server/modules/arrival/routes';
import { authApiRoutes } from '@server/modules/auth/api';
import { brandRoutes } from '@server/modules/brand/routes';
import { countryLockRoutes } from '@server/modules/countrylock/routes';
import { customerRoutes } from '@server/modules/customer/routes';
import { dashboardReportRoutes } from '@server/modules/dashboard/report/routes';
import { dashboardRoutes } from '@server/modules/dashboard/routes';
import { dashboardShareRoutes } from '@server/modules/dashboard/share-routes';
import { desktopApiRoutes } from '@server/modules/desktop/api';
import { filesRoutes } from '@server/modules/files/routes';
import { guideRoutes } from '@server/modules/guide/routes';
import { handoverRoutes } from '@server/modules/handover/routes';
import { itemRoutes } from '@server/modules/item/routes';
import { jobsRoutes } from '@server/modules/jobs/routes';
import { pushRoutes } from '@server/modules/notification/push-routes';
import { notificationRoutes } from '@server/modules/notification/routes';
import { ocrLinkRoutes } from '@server/modules/ocrlink/routes';
import { postelRoutes } from '@server/modules/postel/routes';
import { qcFormRoutes } from '@server/modules/qcform/routes';
import { qrcodeRoutes } from '@server/modules/qrcode/routes';
import { serialQcResultRoutes } from '@server/modules/serial/qc-result-routes';
import { serialRoutes } from '@server/modules/serial/routes';
import { serialwhRoutes } from '@server/modules/serialwh/routes';
import { stickerRoutes } from '@server/modules/sticker/routes';

/**
 * Tabel rute semua modul. Bertipe `RouteTable` (bukan parsial): modul yang lupa didaftarkan = typecheck gagal,
 * jadi tak ada rute tanpa handler nyata yang dapat lolos diam-diam. Tambahkan tabel rute tiap modul di sini
 * (`bun run qc make:module` menyisipkannya otomatis). Kelengkapan terhadap `ApiContract` dijaga tipe `RouteTable`
 * (mapped type atas `ApiId`) dan tes `routes.test.ts` (kunci `getRoutes()` = kunci `API_ROUTES`), tanpa daftar tulis-tangan.
 */
function realRoutes(): RouteTable {
  return {
    ...authApiRoutes(),
    ...accessRoutes(),
    ...brandRoutes(),
    ...activityRoutes(),
    ...countryLockRoutes(),
    ...customerRoutes(),
    ...dashboardRoutes(),
    ...dashboardShareRoutes(),
    ...dashboardReportRoutes(),
    ...filesRoutes(),
    ...itemRoutes(),
    ...handoverRoutes(),
    ...qrcodeRoutes(),
    ...postelRoutes(),
    ...qcFormRoutes(),
    ...notificationRoutes(),
    ...ocrLinkRoutes(),
    ...desktopApiRoutes(),
    ...guideRoutes(),
    ...pushRoutes(),
    ...serialQcResultRoutes(),
    ...serialRoutes(),
    ...serialwhRoutes(),
    ...arrivalRoutes(),
    ...jobsRoutes(),
    ...stickerRoutes(),
  };
}

/** Dibangun sekali per isolate. */
let cached: RouteTable | undefined;

export function getRoutes(): RouteTable {
  cached ??= realRoutes();
  return cached;
}
