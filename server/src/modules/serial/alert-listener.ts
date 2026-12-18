import type { DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { onEvent, type SerialBrokenPayload } from '@server/core/events';
import { serialAlertJobStmt } from './alert-job';

/**
 * Pendengar `serial.declared_broken`: memasang satu baris job surel ke `batch()` aksi (atomik dengan aksinya; aksi yang
 * gagal atau stale tidak meninggalkan job). Mendukung aksi tunggal maupun batch banyak unit sekaligus dalam satu surel.
 */
function brokenListener(env: Env, payload: SerialBrokenPayload): DbStatement[] {
  return [
    serialAlertJobStmt(env, {
      serialId: payload.serialId,
      caseId: payload.caseId,
      eventId: payload.eventId,
      ...(payload.reportId ? { reportId: payload.reportId } : {}),
      ...(payload.items ? { items: payload.items } : {}),
      ...(payload.batchMessage !== undefined ? { batchMessage: payload.batchMessage } : {}),
    }),
  ];
}

/** Mendaftarkan pendengar (idempoten); dipanggil saat modul dimuat dan oleh tes setelah mereset bus. */
export function registerSerialAlertListener(): void {
  onEvent('serial.declared_broken', brokenListener);
}

registerSerialAlertListener();
