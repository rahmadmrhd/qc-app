import { SERIAL_STATUSES, type SerialStatus } from '@shared/serials';
import { z } from 'zod';
import { FILTER_LIST_MAX } from '@/lib/filter-limits';
import type { SerialCaseFilter, SerialReportFilter } from '../queries';

/** Search params halaman Laporan; nilai tak sah dibuang agar URL lama/rusak tetap terbuka. */
export const caseSearchSchema = z.object({
  /** `all` (bawaan bila kosong), `active`, atau `closed`. */
  status: z.enum(['active', 'closed', 'all']).optional().catch(undefined),
  /** Business Unit (banyak nilai = salah satu dari). */
  buIds: z.array(z.string().max(100)).max(FILTER_LIST_MAX).optional().catch(undefined),
  /** Id satu BU: param tunggal lama yang masih diterima; dibaca sebagai `buIds`. */
  bu: z.string().max(100).optional().catch(undefined),
  /** Filter unit berdasarkan status serialnya. */
  statuses: z.array(z.enum(SERIAL_STATUSES)).max(FILTER_LIST_MAX).optional().catch(undefined),
  /** Awalan nomor LP atau serial. */
  q: z.string().max(100).optional().catch(undefined),
  /** Mode tampilan: per induk laporan (bawaan) atau per unit kasus. */
  view: z.enum(['reports', 'units']).optional().catch(undefined),
});
export type CaseSearch = z.infer<typeof caseSearchSchema>;

export function effectiveCaseView(search: CaseSearch): 'reports' | 'units' {
  return search.view ?? 'reports';
}

/** BU yang berlaku: param jamak, atau param tunggal lama sebagai daftar satu nilai. */
export function effectiveBuIds(search: CaseSearch): string[] {
  return search.buIds ?? (search.bu ? [search.bu] : []);
}

/**
 * Status yang berlaku: tanpa pilihan = semua laporan (bawaan, juga bagi tim servis).
 */
export function effectiveCaseStatus(search: CaseSearch): 'active' | 'closed' | 'all' {
  return search.status ?? 'all';
}

/** Filter status unit pada LP yang berlaku di URL. */
export function effectiveReportStatuses(search: CaseSearch): SerialStatus[] {
  return search.statuses ?? [];
}

/** Search params -> masukan `serialReports.list`. */
export function reportFilterOfSearch(search: CaseSearch): SerialReportFilter {
  const status = effectiveCaseStatus(search);
  const query = search.q?.trim() ?? '';
  const buIds = effectiveBuIds(search);
  const statuses = effectiveReportStatuses(search);
  return {
    ...(status === 'all' ? {} : { status }),
    ...(buIds.length > 0 ? { buIds } : {}),
    ...(statuses.length > 0 ? { statuses } : {}),
    ...(query !== '' ? { query } : {}),
  };
}

/** Alias kompatibilitas untuk pemanggil lama `serialCases.list`. */
export function caseFilterOfSearch(search: CaseSearch): SerialCaseFilter {
  const status = effectiveCaseStatus(search);
  const query = search.q?.trim() ?? '';
  const buIds = effectiveBuIds(search);
  const statuses = effectiveReportStatuses(search);
  return {
    ...(status === 'all' ? {} : { status }),
    ...(buIds.length > 0 ? { buIds } : {}),
    ...(statuses.length > 0 ? { statuses } : {}),
    ...(query !== '' ? { query } : {}),
  };
}
