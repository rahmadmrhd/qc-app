import type { ObjectReader } from '@server/core/validate';
import { readFilterList, readObject } from '@server/core/validate';
import type { Assignment } from '@shared/assignments';
import { assignmentKey } from '@shared/assignments';
import type { ListStatusFilter } from '@shared/batch';
import type { BuAssignment } from '@shared/business-units';
import { ALL_BU_KEY } from '@shared/business-units';
import type {
  ApproveAccessRequestInput,
  DeleteRoleInput,
  ListAuditPageInput,
  SaveBusinessUnitInput,
  SaveLocationInput,
  SaveRoleInput,
  SaveUserInput,
  SetBusinessUnitStatusInput,
  SetLocationStatusInput,
  SetUserStatusInput,
} from '@shared/contract';
import type { PartialPermissionMap } from '@shared/permissions';
import { isLevel, isLevelAllowed, isModuleKey } from '@shared/permissions';

const USER_STATUS_VALUES = ['active', 'inactive'] as const;

/** Nama berbeda dari `readAssignments_` di repo.ts (dua fungsi berbeda, bukan duplikat). */
function readAssignmentList(value: unknown, reader: ObjectReader): Assignment[] {
  if (!Array.isArray(value)) {
    reader.fail('assignments', 'Harus berupa daftar penugasan');
    return [];
  }
  const seen = new Set<string>();
  const result: Assignment[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      reader.fail('assignments', 'Penugasan tidak valid');
      continue;
    }
    const { locationId, roleIds } = item as { locationId?: unknown; roleIds?: unknown };
    if (locationId !== null && (typeof locationId !== 'string' || locationId.trim() === '')) {
      reader.fail('assignments', 'Lokasi penugasan tidak valid');
      continue;
    }
    if (!Array.isArray(roleIds) || !roleIds.every((id) => typeof id === 'string')) {
      reader.fail('assignments', 'Role penugasan tidak valid');
      continue;
    }
    const location = locationId === null ? null : (locationId as string).trim();
    if ((roleIds as string[]).every((id) => id.trim() === '')) {
      reader.fail('assignments', 'Penugasan harus punya minimal satu role');
      continue;
    }
    const key = assignmentKey(location);
    if (seen.has(key)) {
      reader.fail('assignments', 'Satu lokasi hanya boleh muncul sekali');
      continue;
    }
    seen.add(key);
    const ids = (roleIds as string[]).map((id) => id.trim()).filter((id) => id !== '');
    result.push({ locationId: location, roleIds: [...new Set(ids)] });
  }
  return result;
}

/** Penugasan BU: pola `readAssignmentList`; `buId` null = Semua BU, tiap entri minimal satu role, BU unik. */
function readBuAssignmentList(value: unknown, reader: ObjectReader): BuAssignment[] {
  if (!Array.isArray(value)) {
    reader.fail('buAssignments', 'Harus berupa daftar penugasan BU');
    return [];
  }
  const seen = new Set<string>();
  const result: BuAssignment[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      reader.fail('buAssignments', 'Penugasan BU tidak valid');
      continue;
    }
    const { buId, roleIds } = item as { buId?: unknown; roleIds?: unknown };
    if (buId !== null && (typeof buId !== 'string' || buId.trim() === '')) {
      reader.fail('buAssignments', 'BU penugasan tidak valid');
      continue;
    }
    if (!Array.isArray(roleIds) || !roleIds.every((id) => typeof id === 'string')) {
      reader.fail('buAssignments', 'Role penugasan BU tidak valid');
      continue;
    }
    const ids = (roleIds as string[]).map((id) => id.trim()).filter((id) => id !== '');
    if (ids.length === 0) {
      reader.fail('buAssignments', 'Penugasan BU harus punya minimal satu role');
      continue;
    }
    const bu = buId === null ? null : (buId as string).trim();
    const key = bu ?? ALL_BU_KEY;
    if (seen.has(key)) {
      reader.fail('buAssignments', 'Satu BU hanya boleh muncul sekali');
      continue;
    }
    seen.add(key);
    result.push({ buId: bu, roleIds: [...new Set(ids)] });
  }
  return result;
}

export function validateSaveUser(raw: unknown): SaveUserInput {
  const reader = readObject(raw);
  const id = reader.optionalId('id');
  const expectedUpdatedAt = reader.optionalId('expectedUpdatedAt');
  const email = reader.email('email');
  const name = reader.str('name', { required: true, max: 100 });
  const status = reader.oneOf('status', USER_STATUS_VALUES);
  const assignments = readAssignmentList(reader.raw('assignments'), reader);
  const buAssignments = readBuAssignmentList(reader.raw('buAssignments'), reader);
  const sharedRaw = reader.raw('sharedAccount');
  if (sharedRaw !== undefined && typeof sharedRaw !== 'boolean') {
    reader.fail('sharedAccount', 'Harus berupa true atau false');
  }
  reader.done();
  const base = { email, name, status, assignments, buAssignments };
  const withShared = typeof sharedRaw === 'boolean' ? { ...base, sharedAccount: sharedRaw } : base;
  return id
    ? { id, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}), ...withShared }
    : withShared;
}

/** Persetujuan permintaan akses: isian pengguna TANPA email dan status (keduanya ditentukan server). */
export function validateApproveAccessRequest(raw: unknown): ApproveAccessRequestInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const expectedUpdatedAt = reader.optionalId('expectedUpdatedAt');
  const user = validateSaveUser({
    name: reader.raw('name'),
    assignments: reader.raw('assignments'),
    buAssignments: reader.raw('buAssignments'),
    sharedAccount: reader.raw('sharedAccount'),
    email: 'permintaan@example.com',
    status: 'active',
  });
  reader.done();
  return {
    id,
    name: user.name,
    assignments: user.assignments,
    buAssignments: user.buAssignments,
    ...(user.sharedAccount === undefined ? {} : { sharedAccount: user.sharedAccount }),
    ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}),
  };
}

export function validateSetUserStatus(raw: unknown): SetUserStatusInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true });
  const status = reader.oneOf('status', USER_STATUS_VALUES);
  reader.done();
  return { id, status };
}

function readPermissions(value: unknown, reader: ObjectReader): PartialPermissionMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    reader.fail('permissions', 'Harus berupa objek');
    return {};
  }
  const result: PartialPermissionMap = {};
  for (const [key, level] of Object.entries(value)) {
    if (!isModuleKey(key) || !isLevel(level)) {
      reader.fail('permissions', `Level untuk "${key}" tidak valid`);
      continue;
    }
    if (!isLevelAllowed(key, level)) {
      reader.fail('permissions', `Level "${level}" tidak tersedia untuk modul "${key}"`);
      continue;
    }
    result[key] = level;
  }
  return result;
}

export function validateSaveRole(raw: unknown): SaveRoleInput {
  const reader = readObject(raw);
  const id = reader.optionalId('id');
  const expectedUpdatedAt = reader.optionalId('expectedUpdatedAt');
  const name = reader.str('name', { required: true, max: 60 });
  const description = reader.str('description', { max: 200 });
  const permissions = readPermissions(reader.raw('permissions'), reader);
  reader.done();
  return id
    ? { id, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}), name, description, permissions }
    : { name, description, permissions };
}

export const PAGE_DEFAULT_LIMIT = 20;
export const PAGE_MAX_LIMIT = 50;

/** Kursor audit: `<ts>~<id>` (id bilangan bulat positif). */
export function parseAuditCursor(cursor: string): { ts: string; id: number } | null {
  const index = cursor.lastIndexOf('~');
  if (index <= 0) return null;
  const id = Number(cursor.slice(index + 1));
  if (!Number.isInteger(id) || id < 1) return null;
  return { ts: cursor.slice(0, index), id };
}

/** Input boleh kosong (null/{}); hasilnya lengkap: limit 1..50 (bawaan 20), aksi dan kata kunci berupa teks. */
export function validateListAudit(raw: unknown): ListAuditPageInput {
  const reader = readObject(raw ?? {});
  const action = reader.str('action', { max: 40 });
  const actions = readFilterList(reader, 'actions', { maxLength: 40 });
  const query = reader.str('query', { max: 100 });
  const cursor = reader.raw('cursor');
  if (
    cursor !== undefined &&
    cursor !== null &&
    (typeof cursor !== 'string' || !parseAuditCursor(cursor))
  ) {
    reader.fail('cursor', 'Kursor tidak valid');
  }
  const limit = reader.raw('limit') ?? PAGE_DEFAULT_LIMIT;
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > PAGE_MAX_LIMIT
  ) {
    reader.fail('limit', `Batas halaman harus 1-${PAGE_MAX_LIMIT}`);
  }
  reader.done();
  return {
    limit: limit as number,
    action,
    query,
    ...(actions ? { actions } : {}),
    ...(typeof cursor === 'string' ? { cursor } : {}),
  };
}

const LOCATION_CODE_PATTERN = /^[A-Z0-9-]+$/;

export function validateSaveLocation(raw: unknown): SaveLocationInput {
  const reader = readObject(raw);
  const id = reader.optionalId('id');
  const expectedUpdatedAt = reader.optionalId('expectedUpdatedAt');
  const code = reader.str('code', { required: true, max: 10 }).toUpperCase();
  const name = reader.str('name', { required: true, max: 100 });
  if (code !== '' && code.length <= 10 && !LOCATION_CODE_PATTERN.test(code)) {
    reader.fail('code', 'Hanya huruf, angka, dan tanda hubung');
  }
  reader.done();
  return id
    ? { id, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}), code, name }
    : { code, name };
}

export function validateSetLocationStatus(raw: unknown): SetLocationStatusInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true });
  const status = reader.oneOf('status', USER_STATUS_VALUES);
  reader.done();
  return { id, status };
}

/** Kode BU mengikuti aturan kode lokasi: huruf besar/angka/tanda hubung, maks. 10. */
export function validateSaveBusinessUnit(raw: unknown): SaveBusinessUnitInput {
  const reader = readObject(raw);
  const id = reader.optionalId('id');
  const expectedUpdatedAt = reader.optionalId('expectedUpdatedAt');
  const code = reader.str('code', { required: true, max: 10 }).toUpperCase();
  const name = reader.str('name', { required: true, max: 100 });
  // Tak dikirim = tak diubah; '' = hapus logo.
  const logo =
    reader.raw('logoFileId') === undefined
      ? {}
      : { logoFileId: reader.str('logoFileId', { max: 100 }) };
  // `toUpperCase()` dapat memanjangkan teks (mis. "ŉ" -> "ʼN"): panjang dan pola diperiksa SETELAH huruf besar.
  if (code !== '' && (code.length > 10 || !LOCATION_CODE_PATTERN.test(code))) {
    reader.fail('code', 'Hanya huruf, angka, dan tanda hubung');
  }
  reader.done();
  return id
    ? { id, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}), code, name, ...logo }
    : { code, name, ...logo };
}

export function validateSetBusinessUnitStatus(raw: unknown): SetBusinessUnitStatusInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true });
  const status = reader.oneOf('status', USER_STATUS_VALUES);
  reader.done();
  return { id, status };
}

export function validateDeleteRole(raw: unknown): DeleteRoleInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true });
  reader.done();
  return { id };
}

const LIST_STATUS_VALUES = ['active', 'inactive', 'deleted', 'all'] as const;

/**
 * Daftar pengguna/role/lokasi/BU: input boleh kosong; `status` opsional (`deleted` hanya bagi `access: manage`, dicek di
 * service). Satu validator untuk keempat model (bentuk masukannya sama).
 */
export function validateListWithStatus(raw: unknown): { status?: ListStatusFilter } | null {
  if (raw === null || raw === undefined) return null;
  const reader = readObject(raw);
  const value = reader.raw('status');
  if (value === undefined || value === null || value === '') {
    reader.done();
    return {};
  }
  const status = reader.oneOf('status', LIST_STATUS_VALUES);
  reader.done();
  return { status };
}

/** `id` saja (get, remove, restore) untuk pengguna, role, lokasi, dan BU. */
export function validateIdInput(raw: unknown): { id: string } {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  reader.done();
  return { id };
}
