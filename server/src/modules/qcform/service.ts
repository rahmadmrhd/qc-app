import { writeAudit } from '@server/core/audit';
import { isGuardFailure } from '@server/core/cas';
import { DbError, type DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError, staleError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { type PlanOutcome, runSingleRecord } from '@server/core/record-batch';
import {
  liveWhere,
  restoreStmt,
  softDeleteStmt,
  stampStmt,
  versionGuardStmt,
} from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { mapDuplicateError } from '@server/modules/access/repo';
import { canActOnItem, visibleBuIds } from '@server/modules/item/access';
import { itemBusinessUnitsOf, itemIdsVisibleIn } from '@server/modules/item/repo';
import type { RemoveResult } from '@shared/batch';
import { buIdsWithLevel } from '@shared/business-units';
import type {
  GetQcFormInput,
  ListQcFormItemOptionsInput,
  ListQcFormsInput,
  ListQcFormVersionsInput,
  QcFormDto,
  QcFormItemOptionDto,
  QcFormItemOptionsPageDto,
  QcFormListDto,
  QcFormStatus,
  QcFormSummaryDto,
  QcFormVersionListDto,
  SaveQcFormInput,
  SetQcFormStatusInput,
} from '@shared/contract';
import { normalizeModelKey } from '@shared/items';
import { hasLevel } from '@shared/permissions';
import type { QcFormField } from '@shared/qc-form';
import { canonicalFieldsJson, parseQcFieldsJson, type QcFormRecord } from './model';
import {
  claimItemsForFormStmts,
  findLiveFormByName,
  findLiveFormUpdatedAts,
  findLiveItemStates,
  findQcFormAny,
  findQcFormVersion,
  insertQcFormStmt,
  insertQcFormVersionStmt,
  listFormRows,
  listLinkedItems,
  listQcFormVersionRows,
  loadFormCounts,
  releaseAllItemsStmt,
  releaseItemsFromFormStmt,
  touchQcFormsStmt,
  updateQcFormStmt,
} from './repo';
import { QC_FORM_LIST_DEFAULT_LIMIT, QC_FORM_OPTIONS_DEFAULT_LIMIT } from './validate';

const NOT_FOUND_MESSAGE = 'Form QC tidak ditemukan';
const STALE_MESSAGE = 'Form QC diubah orang lain; muat ulang halaman lalu ulangi perubahan Anda';
const NAME_TAKEN_MESSAGE = 'Nama form sudah dipakai';
const ITEM_NOT_FOUND_MESSAGE = 'Tipe tidak ditemukan';
const CURSOR_SEPARATOR = '\u001f';

const FORM_CONFLICTS = {
  qc_forms_name: { message: NAME_TAKEN_MESSAGE, field: 'name' },
};
const FORM_BATCH = { conflicts: FORM_CONFLICTS, stale: STALE_MESSAGE };

function canSeeDeleted(user: UserContext): boolean {
  return hasLevel(user.permissions.qcform, 'manage');
}

function itemLabel(brand: string, model: string): string {
  return [brand, model].filter((part) => part !== '').join(' ');
}

function deletedInfo(record: QcFormRecord): { deleted?: { deletedAt: string; deletedBy: string } } {
  return record.deletedAt === ''
    ? {}
    : { deleted: { deletedAt: record.deletedAt, deletedBy: record.deletedBy } };
}

/** Snapshot datar untuk audit; Tipe hanya jumlahnya (identitas Tipe di luar BU pembaca tidak bocor lewat riwayat). */
function formSnapshot(
  record: Pick<QcFormRecord, 'name' | 'description' | 'status'>,
  version: number,
  fieldCount: number,
  itemCount: number,
) {
  return {
    name: record.name,
    description: record.description,
    status: record.status,
    version,
    fields: fieldCount,
    items: itemCount,
  };
}

/** Waktu tulis baru yang SELALU lebih besar dari semua `previous` (agar penjaga `updated_at` tak terkecoh jam yang sama). */
function nextUpdatedAt(env: Env, ...previous: string[]): string {
  const now = nowIso(env);
  let latest = '';
  for (const stamp of previous) {
    if (stamp !== '' && stamp > latest) latest = stamp;
  }
  if (latest === '' || now > latest) return now;
  return new Date(Date.parse(latest) + 1).toISOString();
}

interface FormParts {
  version: number;
  versionId: string;
  fields: QcFormField[];
  /** Tipe tertaut yang terlihat bagi `user`. */
  items: { id: string; label: string }[];
  /** Jumlah SEMUA Tipe hidup tertaut (juga yang di luar BU pembaca; hanya angka). */
  itemTotal: number;
  resultCount: number;
}

async function loadParts(env: Env, record: QcFormRecord, user: UserContext): Promise<FormParts> {
  const [version, linked, counts] = await Promise.all([
    findQcFormVersion(env.DB, record.currentVersionId),
    listLinkedItems(env.DB, record.id),
    loadFormCounts(env.DB, [record.id]),
  ]);
  const visible = await itemIdsVisibleIn(
    env.DB,
    linked.map((item) => item.id),
    visibleBuIds(user),
  );
  return {
    version: version?.version ?? 0,
    versionId: version?.id ?? '',
    fields: parseQcFieldsJson(version?.fieldsJson ?? '[]'),
    items: linked
      .filter((item) => visible.has(item.id))
      .map((item) => ({ id: item.id, label: itemLabel(item.brand, item.model) })),
    itemTotal: linked.length,
    resultCount: counts.get(record.id)?.resultCount ?? 0,
  };
}

function toDto(record: QcFormRecord, parts: FormParts): QcFormDto {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    status: record.status,
    version: parts.version,
    versionId: parts.versionId,
    fields: parts.fields,
    items: parts.items,
    itemCount: parts.itemTotal,
    resultCount: parts.resultCount,
    createdAt: record.createdAt,
    createdBy: record.createdBy,
    updatedAt: record.updatedAt,
    updatedBy: record.updatedBy,
    ...deletedInfo(record),
  };
}

/** Form menurut id bagi pembaca: terhapus hanya untuk `qcform: manage`, selain itu (dan id tak dikenal) `NOT_FOUND`. */
async function readableForm(env: Env, id: string, user: UserContext): Promise<QcFormRecord> {
  const found = await findQcFormAny(env.DB, id);
  if (!found || (found.deletedAt !== '' && !canSeeDeleted(user))) {
    throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  }
  return found;
}

export async function getQcForm(
  env: Env,
  input: GetQcFormInput,
  user: UserContext,
): Promise<QcFormDto> {
  const record = await readableForm(env, input.id, user);
  return toDto(record, await loadParts(env, record, user));
}

const VERSION_PAGE = 20;

/**
 * Riwayat isian form (dasar "Bandingkan" dan "Kembalikan" di web). Hak baca sama dengan `qcForms.get`. Mengembalikan
 * versi lama tidak punya rute sendiri: klien menyimpan isian lama lewat `qcForms.save`, sehingga lahir versi BARU dan
 * hasil pengisian lama tetap merujuk versinya.
 */
export async function listQcFormVersions(
  env: Env,
  input: ListQcFormVersionsInput,
  user: UserContext,
): Promise<QcFormVersionListDto> {
  const record = await readableForm(env, input.id, user);
  const rows = await listQcFormVersionRows(
    env.DB,
    record.id,
    input.before ?? null,
    VERSION_PAGE + 1,
  );
  const page = rows.slice(0, VERSION_PAGE);
  return {
    versions: page.map((row) => ({
      id: row.id,
      version: row.version,
      fields: parseQcFieldsJson(row.fieldsJson),
      createdAt: row.createdAt,
      createdBy: row.createdBy,
    })),
    nextBefore: rows.length > VERSION_PAGE ? (page.at(-1)?.version ?? null) : null,
  };
}

/** Gerbang baca untuk modul lain (mis. Serial): aturan yang sama dengan `qcForms.get`. */
export async function assertQcFormReadable(env: Env, id: string, user: UserContext): Promise<void> {
  await readableForm(env, id, user);
}

function parseCursor(cursor: string | undefined): { name: string; id: string } | null {
  if (!cursor) return null;
  const at = cursor.lastIndexOf(CURSOR_SEPARATOR);
  if (at <= 0) throw appError('VALIDATION', 'Kursor tidak valid', { cursor: 'Kursor tidak valid' });
  return { name: cursor.slice(0, at), id: cursor.slice(at + 1) };
}

export async function listQcForms(
  env: Env,
  input: ListQcFormsInput | null,
  user: UserContext,
): Promise<QcFormListDto> {
  const filter = input?.status ?? 'all';
  if (filter === 'deleted' && !canSeeDeleted(user)) {
    throw appError('FORBIDDEN', 'Anda tidak berhak melihat form terhapus');
  }
  const limit = input?.limit ?? QC_FORM_LIST_DEFAULT_LIMIT;
  const rows = await listFormRows(env.DB, {
    state: filter === 'deleted' ? 'deleted' : 'live',
    ...(filter === 'active' || filter === 'inactive' ? { status: filter } : {}),
    query: (input?.query ?? '').trim().toLowerCase(),
    cursor: parseCursor(input?.cursor),
    limit,
  });
  const page = rows.slice(0, limit);
  const counts = await loadFormCounts(
    env.DB,
    page.map((row) => row.record.id),
  );
  const items = page.map(
    (row): QcFormSummaryDto => ({
      id: row.record.id,
      name: row.record.name,
      status: row.record.status,
      version: row.version,
      fieldCount: row.fieldCount,
      itemCount: counts.get(row.record.id)?.itemCount ?? 0,
      resultCount: counts.get(row.record.id)?.resultCount ?? 0,
      updatedAt: row.record.updatedAt,
      ...deletedInfo(row.record),
    }),
  );
  const last = page[page.length - 1];
  return {
    items,
    nextCursor:
      rows.length > limit && last
        ? `${last.record.name}${CURSOR_SEPARATOR}${last.record.id}`
        : null,
  };
}

/** Menjalankan `batch()` tulis: penjaga yang gagal = versi usang; duplikat nama = `CONFLICT` nama. */
async function writeBatch(env: Env, stmts: DbStatement[]): Promise<void> {
  try {
    await env.DB.batch(stmts);
  } catch (error) {
    if (isGuardFailure(error)) throw staleError(STALE_MESSAGE);
    if (error instanceof DbError && error.kind === 'duplicate') {
      if (error.key?.startsWith('qc_form_versions_')) throw staleError(STALE_MESSAGE);
      throw mapDuplicateError(error, FORM_CONFLICTS);
    }
    throw error;
  }
}

function itemsFail(message: string) {
  return appError('NOT_FOUND', message, { itemIds: message });
}

export async function saveQcForm(
  env: Env,
  input: SaveQcFormInput,
  user: UserContext,
): Promise<QcFormDto> {
  const existing = input.id ? await findQcFormAny(env.DB, input.id) : null;
  // Form terhapus tidak dapat disimpan (pulihkan dulu): dijawab seperti id tak dikenal.
  const unavailable = existing === null || existing.deletedAt !== '';
  if (input.id && unavailable) {
    throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  }
  if (existing && input.expectedUpdatedAt !== existing.updatedAt) {
    throw staleError(STALE_MESSAGE);
  }

  const formId = existing?.id ?? newId();
  const latest = existing ? await findQcFormVersion(env.DB, existing.currentVersionId) : null;
  const newJson = canonicalFieldsJson(input.fields);
  const fieldsChanged =
    !latest || canonicalFieldsJson(parseQcFieldsJson(latest.fieldsJson)) !== newJson;
  const version = fieldsChanged ? (latest?.version ?? 0) + 1 : (latest?.version ?? 0);
  const versionId = fieldsChanged ? newId() : (latest?.id ?? '');

  // Tipe: hanya yang terlihat DAN boleh diubah (level `edit` pada SEMUA BU-nya) yang dapat dipilih/dilepas.
  // Tipe di luar hak dijawab sama dengan Tipe tak dikenal; Tipe milik form ini yang di luar hak tetap terpasang.
  const owned = existing ? await listLinkedItems(env.DB, existing.id) : [];
  const ownedIds = new Set(owned.map((item) => item.id));
  const candidateIds = [...new Set([...input.itemIds, ...ownedIds])];
  const [states, visible, businessUnits] = await Promise.all([
    findLiveItemStates(env.DB, candidateIds),
    itemIdsVisibleIn(env.DB, candidateIds, visibleBuIds(user)),
    itemBusinessUnitsOf(env.DB, candidateIds),
  ]);
  const manageable = (id: string): boolean =>
    visible.has(id) &&
    canActOnItem(
      user,
      (businessUnits.get(id) ?? []).map((bu) => bu.id),
      'edit',
    );
  for (const id of input.itemIds) {
    if (!states.has(id) || !visible.has(id)) throw itemsFail(ITEM_NOT_FOUND_MESSAGE);
    if (!ownedIds.has(id) && !manageable(id)) throw itemsFail(ITEM_NOT_FOUND_MESSAGE);
  }
  const toAdd = input.itemIds.filter((id) => !ownedIds.has(id));
  const toRemove = owned
    .filter((item) => manageable(item.id) && !input.itemIds.includes(item.id))
    .map((item) => item.id);
  const finalItemCount = owned.length - toRemove.length + toAdd.length;
  const lostFormIds = [
    ...new Set(
      toAdd
        .map((id) => states.get(id)?.qcFormId ?? '')
        .filter((prevId) => prevId !== '' && prevId !== formId),
    ),
  ].sort();
  const lostUpdatedAts =
    lostFormIds.length > 0 ? await findLiveFormUpdatedAts(env.DB, lostFormIds) : [];

  const now = nextUpdatedAt(
    env,
    existing?.updatedAt ?? '',
    ...toAdd.map((id) => states.get(id)?.updatedAt ?? ''),
    ...toRemove.map((id) => states.get(id)?.updatedAt ?? ''),
    ...lostUpdatedAts,
  );
  const status: QcFormStatus = input.status ?? existing?.status ?? 'active';
  const record: QcFormRecord = {
    id: formId,
    name: input.name,
    description: input.description,
    status,
    currentVersionId: versionId,
    createdAt: existing?.createdAt ?? now,
    createdBy: existing?.createdBy ?? user.email,
    updatedAt: now,
    updatedBy: user.email,
    deletedAt: '',
    deletedBy: '',
  };
  const fieldCount = input.fields.filter((field) => field.type !== 'section').length;
  const before = existing
    ? formSnapshot(
        existing,
        latest?.version ?? 0,
        parseQcFieldsJson(latest?.fieldsJson ?? '[]').filter((f) => f.type !== 'section').length,
        owned.length,
      )
    : null;
  const stmts: DbStatement[] = [];
  if (existing) {
    stmts.push(
      versionGuardStmt(env.DB, 'qc_forms', existing.id, existing.updatedAt, 'live'),
      updateQcFormStmt(env.DB, record),
    );
    if (fieldsChanged) {
      stmts.push(
        insertQcFormVersionStmt(
          env.DB,
          { id: versionId, formId, version, fieldsJson: newJson },
          now,
          user.email,
        ),
      );
    }
  } else {
    stmts.push(
      insertQcFormStmt(env.DB, record),
      insertQcFormVersionStmt(
        env.DB,
        { id: versionId, formId, version, fieldsJson: newJson },
        now,
        user.email,
      ),
    );
  }
  stmts.push(
    ...claimItemsForFormStmts(env.DB, formId, toAdd, now, user.email),
    ...releaseItemsFromFormStmt(env.DB, formId, toRemove, now, user.email),
    ...touchQcFormsStmt(env.DB, lostFormIds, now, user.email),
    writeAudit(env.DB, {
      ts: now,
      actor: user.email,
      action: existing ? 'qcform.update' : 'qcform.create',
      target: record.name,
      targetId: formId,
      before,
      after: formSnapshot(record, version, fieldCount, finalItemCount),
    }),
  );
  await writeBatch(env, stmts);
  const saved = await findQcFormAny(env.DB, formId);
  if (!saved) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  return toDto(saved, await loadParts(env, saved, user));
}

type Loaded = { record: QcFormRecord };

async function loadForAction(env: Env, id: string, state: 'live' | 'any'): Promise<Loaded> {
  const record = await findQcFormAny(env.DB, id);
  if (!record || (state === 'live' && record.deletedAt !== '')) {
    throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  }
  return { record };
}

async function currentSnapshot(env: Env, record: QcFormRecord, items: number) {
  const version = await findQcFormVersion(env.DB, record.currentVersionId);
  const fields = parseQcFieldsJson(version?.fieldsJson ?? '[]');
  return formSnapshot(
    record,
    version?.version ?? 0,
    fields.filter((f) => f.type !== 'section').length,
    items,
  );
}

async function planStatus(
  env: Env,
  found: Loaded,
  status: QcFormStatus,
  user: UserContext,
): Promise<PlanOutcome<QcFormDto>> {
  const { record } = found;
  if (record.status === status)
    return { unchanged: toDto(record, await loadParts(env, record, user)) };
  const now = nextUpdatedAt(env, record.updatedAt);
  const updated: QcFormRecord = { ...record, status, updatedAt: now, updatedBy: user.email };
  const parts = await loadParts(env, record, user);
  return {
    dto: toDto(updated, parts),
    stmts: [
      versionGuardStmt(env.DB, 'qc_forms', record.id, record.updatedAt, 'live'),
      env.DB.prepare('UPDATE qc_forms SET status = ? WHERE id = ?').bind(status, record.id),
      stampStmt(env.DB, 'qc_forms', record.id, now, user.email),
      writeAudit(env.DB, {
        ts: now,
        actor: user.email,
        action: status === 'active' ? 'qcform.activate' : 'qcform.deactivate',
        target: record.name,
        targetId: record.id,
        before: await currentSnapshot(env, record, parts.itemTotal),
        after: await currentSnapshot(env, updated, parts.itemTotal),
      }),
    ],
  };
}

/**
 * Hapus lunak: hanya form Nonaktif; sudah terhapus = `unchanged` (tanpa audit, `deleted_at` asli utuh). Semua Tipe
 * dilepas (`items.qc_form_id` dikosongkan); hasil pengisian (`serial_qc_results`) tidak disentuh sama sekali.
 */
async function planRemove(
  env: Env,
  found: Loaded,
  user: UserContext,
): Promise<PlanOutcome<RemoveResult>> {
  const { record } = found;
  if (record.deletedAt !== '') return { unchanged: { id: record.id } };
  if (record.status !== 'inactive') {
    throw appError('CONFLICT', 'Nonaktifkan form dulu sebelum dihapus');
  }
  const linked = await listLinkedItems(env.DB, record.id);
  const now = nextUpdatedAt(env, record.updatedAt, ...linked.map((item) => item.updatedAt));
  return {
    dto: { id: record.id },
    stmts: [
      versionGuardStmt(env.DB, 'qc_forms', record.id, record.updatedAt, 'live'),
      softDeleteStmt(env.DB, 'qc_forms', record.id, user.email, now),
      stampStmt(env.DB, 'qc_forms', record.id, now, user.email),
      releaseAllItemsStmt(env.DB, record.id, now, user.email),
      writeAudit(env.DB, {
        ts: now,
        actor: user.email,
        action: 'qcform.delete',
        target: record.name,
        targetId: record.id,
        before: await currentSnapshot(env, record, linked.length),
        after: { ...(await currentSnapshot(env, record, 0)), deleted: true },
      }),
    ],
  };
}

/** Pulihkan: kembali Nonaktif tanpa Tipe; belum terhapus = `unchanged`; nama yang kini dipakai form hidup = `CONFLICT`. */
async function planRestore(
  env: Env,
  found: Loaded,
  user: UserContext,
): Promise<PlanOutcome<QcFormDto>> {
  const { record } = found;
  if (record.deletedAt === '') {
    return { unchanged: toDto(record, await loadParts(env, record, user)) };
  }
  if (await findLiveFormByName(env.DB, record.name, record.id)) {
    throw appError('CONFLICT', NAME_TAKEN_MESSAGE, { name: NAME_TAKEN_MESSAGE });
  }
  const now = nextUpdatedAt(env, record.updatedAt);
  const restored: QcFormRecord = {
    ...record,
    status: 'inactive',
    updatedAt: now,
    updatedBy: user.email,
    deletedAt: '',
    deletedBy: '',
  };
  return {
    dto: toDto(restored, await loadParts(env, restored, user)),
    stmts: [
      versionGuardStmt(env.DB, 'qc_forms', record.id, record.updatedAt, 'deleted'),
      restoreStmt(env.DB, 'qc_forms', record.id),
      env.DB.prepare("UPDATE qc_forms SET status = 'inactive' WHERE id = ?").bind(record.id),
      stampStmt(env.DB, 'qc_forms', record.id, now, user.email),
      writeAudit(env.DB, {
        ts: now,
        actor: user.email,
        action: 'qcform.restore',
        target: record.name,
        targetId: record.id,
        before: { ...(await currentSnapshot(env, record, 0)), deleted: true },
        after: await currentSnapshot(env, restored, 0),
      }),
    ],
  };
}

export function setQcFormStatus(
  env: Env,
  input: SetQcFormStatusInput,
  user: UserContext,
): Promise<QcFormDto> {
  return runSingleRecord(
    env,
    input.id,
    async (id) => planStatus(env, await loadForAction(env, id, 'live'), input.status, user),
    FORM_BATCH,
  );
}

export function removeQcForm(
  env: Env,
  input: GetQcFormInput,
  user: UserContext,
): Promise<RemoveResult> {
  return runSingleRecord(
    env,
    input.id,
    async (id) => planRemove(env, await loadForAction(env, id, 'any'), user),
    FORM_BATCH,
  );
}

export function restoreQcForm(
  env: Env,
  input: GetQcFormInput,
  user: UserContext,
): Promise<QcFormDto> {
  return runSingleRecord(
    env,
    input.id,
    async (id) => planRestore(env, await loadForAction(env, id, 'any'), user),
    FORM_BATCH,
  );
}

interface OptionRow {
  id: string;
  brand_name: string | null;
  model: string;
  key: string;
  qc_form_id: string | null;
  form_name: string | null;
}

/**
 * Pemilih Tipe untuk form QC: hanya Tipe HIDUP yang terlihat dan boleh diubah penulis (level `item: edit` pada SEMUA
 * BU-nya), berkursor menurut kunci item. Tipe yang sudah berform lain membawa nama form itu (dasar peringatan pindah).
 */
export async function queryQcFormItemOptions(
  env: Env,
  user: UserContext,
  input: ListQcFormItemOptionsInput,
): Promise<QcFormItemOptionsPageDto> {
  const editable = buIdsWithLevel(user.businessUnits, 'item', 'edit');
  if (editable.length === 0) return { items: [], nextCursor: null };
  const limit = input.limit ?? QC_FORM_OPTIONS_DEFAULT_LIMIT;
  const where: string[] = [
    `EXISTS (SELECT 1 FROM item_business_units x WHERE x.item_id = i.id AND x.bu_id IN (${editable.map(() => '?').join(',')}))`,
  ];
  const binds: unknown[] = [...editable];
  const skip = [...new Set([...editable, ...user.deletedBuIds])];
  where.push(
    `NOT EXISTS (SELECT 1 FROM item_business_units y WHERE y.item_id = i.id AND y.bu_id NOT IN (${skip.map(() => '?').join(',')}))`,
  );
  binds.push(...skip);
  if (input.ids) {
    where.push(`i.id IN (${input.ids.map(() => '?').join(',')})`);
    binds.push(...input.ids);
  } else {
    const query = normalizeModelKey(input.query ?? '');
    if (query !== '') {
      where.push('(LOCATE(?, i.`key`) > 0 OR LOCATE(?, i.alias_keys) > 0)');
      binds.push(query, query);
    }
    if (input.cursor) {
      where.push('i.`key` > ?');
      binds.push(input.cursor);
    }
  }
  const rows = await env.DB.prepare(
    `SELECT i.id, b.name AS brand_name, i.model, i.\`key\`, i.qc_form_id, f.name AS form_name FROM items i LEFT JOIN brands b ON b.id = i.brand_id LEFT JOIN qc_forms f ON f.id = i.qc_form_id AND ${liveWhere('f')} WHERE ${liveWhere('i')} AND ${where.join(' AND ')} ORDER BY i.\`key\` LIMIT ?`,
  )
    .bind(...binds, input.ids ? input.ids.length : limit + 1)
    .all<OptionRow>();
  const page = input.ids ? rows.results : rows.results.slice(0, limit);
  const last = page[page.length - 1];
  // Pemeriksaan tepat (BU terhapus diabaikan seperti `canActOnItem`) atas hasil saringan SQL.
  const businessUnits = await itemBusinessUnitsOf(
    env.DB,
    page.map((row) => row.id.trim()),
  );
  const items = page
    .filter((row) =>
      canActOnItem(
        user,
        (businessUnits.get(row.id.trim()) ?? []).map((bu) => bu.id),
        'edit',
      ),
    )
    .map(
      (row): QcFormItemOptionDto => ({
        id: row.id.trim(),
        label: itemLabel(row.brand_name ?? '', row.model.trim()),
        qcFormId: row.form_name === null ? '' : (row.qc_form_id ?? '').trim(),
        qcFormName: row.form_name ?? '',
      }),
    );
  return {
    items,
    nextCursor: !input.ids && rows.results.length > limit && last ? last.key : null,
  };
}
