import { writeAudit } from '@server/core/audit';
import type { DbStatement, Preparer } from '@server/core/db';

/** Aksi audit Barang Masuk (terpetakan ke jenis `arrival` di `shared/audit.ts`). */
export const ARRIVAL_AUDIT = {
  import: 'arrival.import',
  update: 'arrival.update',
  delete: 'arrival.delete',
  restore: 'arrival.restore',
} as const;

export type ArrivalAuditAction = (typeof ARRIVAL_AUDIT)[keyof typeof ARRIVAL_AUDIT];

export interface ArrivalAuditArgs {
  action: ArrivalAuditAction;
  actor: string;
  targetId: string;
  target: string;
  ts: string;
  before?: unknown;
  after?: unknown;
}

/** Pernyataan INSERT audit dengan `targetId` = id entry Barang Masuk (wajib bagi `audit-target.test.ts`). */
export function arrivalAuditStmt(db: Preparer, args: ArrivalAuditArgs): DbStatement {
  return writeAudit(db, {
    ts: args.ts,
    actor: args.actor,
    action: args.action,
    target: args.target,
    targetId: args.targetId,
    before: args.before ?? null,
    after: args.after ?? null,
  });
}
