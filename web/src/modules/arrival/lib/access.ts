import type { MeDto } from '@shared/contract';
import { buIdsWithLevelOf, liveBuIdsWithLevelOf } from '@/modules/auth/permissions';

/** Boleh mengimpor Barang Masuk baru: `arrival: edit` pada minimal satu BU hidup. */
export function canImportArrival(me: MeDto | null | undefined): boolean {
  return liveBuIdsWithLevelOf(me, 'arrival', 'edit').length > 0;
}

/** Memegang `arrival: edit` pada minimal satu BU (termasuk BU terhapus: untuk tampilan Terhapus dan pemulihan). */
export function canEditAnyArrival(me: MeDto | null | undefined): boolean {
  return buIdsWithLevelOf(me, 'arrival', 'edit').length > 0;
}

/** Boleh mengubah, menghapus, atau memulihkan entry pada BU tertentu. */
export function canEditArrivalBu(me: MeDto | null | undefined, buId: string): boolean {
  return buIdsWithLevelOf(me, 'arrival', 'edit').includes(buId);
}

/** Pilihan BU hidup untuk chip filter daftar Barang Masuk (hanya BU yang boleh dibaca). */
export function arrivalFilterBus(
  me: MeDto | null | undefined,
): Array<{ id: string; code: string; name: string }> {
  if (!me) return [];
  const allowed = new Set(liveBuIdsWithLevelOf(me, 'arrival', 'view'));
  return (me.businessUnits ?? [])
    .filter((bu) => !bu.deleted && allowed.has(bu.id))
    .map((bu) => ({ id: bu.id, code: bu.code, name: bu.name }));
}
