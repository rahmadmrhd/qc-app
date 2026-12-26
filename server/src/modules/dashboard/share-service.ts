/**
 * Layanan tautan dashboard publik (spek dashboard bagian 7): membekukan cakupan saat dibagikan, membuat token,
 * mendaftar, dan mencabut. Izin minimal `dashboard: edit` dijaga rute; baris menurut `access.ts` (milik sendiri, atau
 * semua bagi `manage`/super admin).
 */
import { writeAudit } from '@server/core/audit';
import { isGuardFailure } from '@server/core/cas';
import { type Env, nowIso, nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { newId } from '@server/core/id';
import type { UserContext } from '@server/modules/access/context';
import { stripTrailingSlashes } from '@server/modules/auth/oauth';
import type { DashboardFilterInput } from '@shared/dashboard';
import { widgetMeta } from '@shared/dashboard';
import type { ReportScope } from '@shared/dashboard-report';
import type {
  CreateShareInput,
  DashboardShareDto,
  ShareScope,
  ShareWidgetScope,
  UpdateShareInput,
} from '@shared/dashboard-share';
import { SHARE_LIMITS, scopeBuIds, shareExpiry, shareStatus } from '@shared/dashboard-share';
import { dashboardScopeOf, mayManageRow } from './access';
import { allowedWidgetIds, resolveScope } from './scope';
import { signShareToken } from './share-link';
import {
  activeLimitGuardStmts,
  ensureShareLockStmt,
  insertShareStmt,
  listShares,
  loadShare,
  parseScope,
  revokeShareStmt,
  type ShareRow,
  updateGuardStmt,
  updateShareStmt,
} from './share-repo';
import { assertShareInput } from './share-validate';

/** URL tautan: disusun server dari `APP_ORIGIN` (tidak pernah dari header permintaan). */
export function shareUrl(env: Env, token: string): string {
  const origin = stripTrailingSlashes(env.APP_ORIGIN?.trim() ?? '');
  if (origin === '') throw appError('UNAVAILABLE', 'APP_ORIGIN belum dikonfigurasi di server');
  return `${origin}/dashboard-publik/${token}`;
}

/** Isi yang dibekukan (tanpa rentang): dipakai tautan (`freezeScope`) dan laporan terjadwal (`freezeContent`). */
export interface FreezeContentInput {
  filter: DashboardFilterInput;
  locationFiltered?: boolean;
  widgets: ShareWidgetScope[];
  offers: string[];
}

/**
 * Membekukan cakupan: BU dan lokasi menjadi himpunan id eksplisit hasil `resolveScope` (hak pembagi saat ini diiris
 * dengan pilihan), BUKAN masukan mentah, sehingga BU yang ditambahkan ke pembagi kemudian tidak ikut. Daftar BU/lokasi
 * kosong dibaca "tanpa filter" (tetap dibatasi hak pembagi), tidak pernah menjadi "semua". Lokasi hanya dibekukan
 * untuk modul yang dipakai widget terpilih (Serah Terima, stok stiker; Serial/Laporan hanya bila `locationFiltered`).
 * `filter.from`/`to` hanya dipakai agar `resolveScope` memiliki rentang sah (isi cakupan tidak bergantung padanya).
 * `options.trustedLists`: lewati batas `FILTER_LIST_MAX` pada daftar BU/lokasi (hanya simpan laporan terjadwal).
 * `options.rejectOutsideRights`: pesan galat generik bila ADA bagian pilihan (widget, BU, lokasi) di luar hak
 * `user`, alih-alih mengiris diam-diam (pelaku bukan pemilik yang mengubah cakupan laporan orang lain).
 * Validasi isi (judul, rentang, batas widget) milik pemanggil; di sini hanya hak: widget di luar hak = `VALIDATION`.
 */
export function freezeContent(
  user: UserContext,
  input: FreezeContentInput,
  nowMs: number,
  options: { trustedLists?: boolean; rejectOutsideRights?: string } = {},
): ReportScope {
  const outside = options.rejectOutsideRights;
  const allowed = new Set(allowedWidgetIds(user));
  if (input.widgets.some((widget) => !allowed.has(widget.id))) {
    if (outside !== undefined) throw appError('VALIDATION', outside);
    throw appError('VALIDATION', 'Ada widget di luar hak akses Anda', {
      widgets: 'Ada widget di luar hak akses Anda',
    });
  }
  const locationFiltered = input.locationFiltered === true;
  const chosenLocations = input.filter.locationIds ?? [];
  if (locationFiltered && chosenLocations.length === 0) {
    throw appError('VALIDATION', 'Pilih minimal satu lokasi untuk membatasi lokasi', {
      'filter.locationIds': 'Pilih minimal satu lokasi',
    });
  }
  const buIds = input.filter.buIds ?? [];
  const resolved = resolveScope(
    user,
    {
      from: input.filter.from,
      to: input.filter.to,
      ...(buIds.length > 0 ? { buIds } : {}),
      // Lokasi pilihan membatasi lokasi Serah Terima/stok TERLEPAS dari `locationFiltered`; flag itu hanya mengatur
      // apakah lokasi juga menjadi saringan Serial/Laporan (di bawah).
      ...(chosenLocations.length > 0 ? { locationIds: chosenLocations } : {}),
    },
    nowMs,
    // Hanya penyimpanan laporan yang melonggarkan batas daftar (validator laporan sudah membatasi ke
    // `REPORT_LIMITS.scopeIdsMax`); tautan bagikan tetap memakai `FILTER_LIST_MAX`.
    options.trustedLists === true ? { trustedLists: true } : {},
  );
  const groups = new Set(input.widgets.map((widget) => widgetMeta(widget.id).group));
  const locationIds = new Set<string>();
  if (outside !== undefined) {
    const inside = (chosen: readonly string[], kept: readonly string[]): boolean => {
      const set = new Set(kept);
      return chosen.every((id) => set.has(id));
    };
    // Tiap BU pilihan harus sah untuk minimal satu grup ber-BU yang dipilih (Serial/Laporan atau Barang Masuk).
    const rightful = !groups.has('arrival')
      ? resolved.buIds
      : [
          ...(groups.has('serial') || groups.has('report') ? resolved.buIds : []),
          ...resolved.arrivalBuIds,
        ];
    const outsideBu = buIds.length > 0 && !inside(buIds, rightful);
    const outsideHandover =
      groups.has('handover') && !inside(chosenLocations, resolved.handoverLocationIds);
    const outsideStock =
      groups.has('sticker') && !inside(chosenLocations, resolved.stockLocationIds);
    if (outsideBu || outsideHandover || outsideStock) throw appError('VALIDATION', outside);
  }
  if (groups.has('handover')) for (const id of resolved.handoverLocationIds) locationIds.add(id);
  if (groups.has('sticker')) for (const id of resolved.stockLocationIds) locationIds.add(id);
  if (locationFiltered && (groups.has('serial') || groups.has('report'))) {
    for (const id of resolved.serialLocationIds ?? []) locationIds.add(id);
  }
  // Hanya-Barang-Masuk: BU Serial tak dibekukan agar nama BU yang tak relevan tak tampil di tautan.
  const arrivalOnlyBu = groups.has('arrival') && !groups.has('serial') && !groups.has('report');
  return {
    buIds: arrivalOnlyBu ? [] : resolved.buIds,
    ...(groups.has('arrival') ? { arrivalBuIds: resolved.arrivalBuIds } : {}),
    locationIds: [...locationIds],
    locationFiltered,
    widgets: input.widgets.map((widget) => ({ id: widget.id, filters: widget.filters ?? {} })),
    offers: [...new Set(input.offers)],
  };
}

/** Membekukan cakupan tautan: validasi isi tautan, lalu `freezeContent` ditambah rentang. */
export function freezeScope(user: UserContext, input: CreateShareInput, nowMs: number): ShareScope {
  assertShareInput(input);
  return { ...freezeContent(user, input, nowMs), range: input.range };
}

export async function toShareDto(
  env: Env,
  row: ShareRow,
  nowText: string,
  withUrl: boolean,
): Promise<DashboardShareDto> {
  const status = shareStatus(row, nowText);
  const dto: DashboardShareDto = {
    id: row.id,
    title: row.title,
    createdBy: row.created_by,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    status,
    widgetCount: parseScope(row.scope)?.widgets.length ?? 0,
    reportId: row.report_id,
  };
  if (withUrl && status === 'active') {
    const token = await signShareToken(env.SESSION_SECRET, row.id, Date.parse(row.expires_at));
    dto.url = shareUrl(env, token);
  }
  return dto;
}

/** Pembagi, atau pengelola semua (`manage`/super admin), boleh menyalin tautan dan mengelolanya penuh. */
export function mayCopyUrl(user: UserContext, row: ShareRow): boolean {
  return mayManageRow(user, row.created_by);
}

/**
 * Baris tautan yang BOLEH dikelola pemanggil (SATU gerbang untuk View, pencabutan, dan log aktivitas tautan): tak
 * dikenal atau milik orang lain bagi pemegang `dashboard: edit` = `NOT_FOUND` seragam (termasuk tautan terbitan laporan
 * terjadwal). Izin modul minimal `edit` dijaga pemanggil.
 */
export async function loadReadableShare(
  env: Env,
  user: UserContext,
  id: string,
): Promise<ShareRow> {
  const row = await loadShare(env.DB, id);
  if (!row || !mayCopyUrl(user, row)) {
    throw appError('NOT_FOUND', 'Tautan tidak ditemukan');
  }
  return row;
}

export async function createShare(
  env: Env,
  user: UserContext,
  input: CreateShareInput,
): Promise<DashboardShareDto> {
  const nowMs = nowOf(env);
  const scope = freezeScope(user, input, nowMs);
  if (env.SESSION_SECRET === '') throw appError('UNAVAILABLE', 'Rahasia sesi belum dikonfigurasi');
  shareUrl(env, 'x'); // gagal lebih awal bila APP_ORIGIN kosong
  const now = nowIso(env);
  const expiry = shareExpiry(input, nowMs);
  if (!expiry.ok) {
    throw appError('VALIDATION', 'Input tidak valid', { [expiry.field]: expiry.message });
  }
  const id = newId();
  const title = input.title.trim();
  const row: ShareRow = {
    id,
    title,
    created_by: user.email,
    created_at: now,
    expires_at: new Date(expiry.ms).toISOString(),
    revoked_at: '',
    revoked_by: '',
    scope: JSON.stringify(scope),
    report_id: '',
  };
  // Batas tautan aktif dijaga DI DALAM batch (kunci baris pembagi + penjaga hitungan): pembuatan serentak diserialkan,
  // jadi total aktif tak pernah melewati batas.
  await env.DB.batch([ensureShareLockStmt(env.DB, user.email)]);
  try {
    await env.DB.batch([
      ...activeLimitGuardStmts(env.DB, user.email, now, SHARE_LIMITS.activePerSharer),
      insertShareStmt(env.DB, row),
      writeAudit(env.DB, {
        ts: now,
        actor: user.email,
        action: 'dashboard.share_create',
        target: `dashboard_share:${id}`,
        targetId: id,
        after: {
          title,
          expiresAt: row.expires_at,
          range: scope.range,
          widgets: scope.widgets.map((widget) => widget.id),
          buCount: scopeBuIds(scope).length,
          locationFiltered: scope.locationFiltered,
        },
      }),
    ]);
  } catch (error) {
    if (isGuardFailure(error)) {
      throw appError(
        'CONFLICT',
        `Tautan aktif Anda sudah ${SHARE_LIMITS.activePerSharer}; cabut yang tidak dipakai dulu`,
      );
    }
    throw error;
  }
  return toShareDto(env, row, now, true);
}

export async function listDashboardShares(
  env: Env,
  user: UserContext,
): Promise<DashboardShareDto[]> {
  const now = nowIso(env);
  // Pemegang `edit` hanya melihat tautannya sendiri; `manage`/super admin semua. Tiap baris yang dikembalikan dapat
  // dikelola penuh pemanggil (termasuk `url`).
  const rows = await listShares(
    env.DB,
    false,
    dashboardScopeOf(user) === 'all' ? undefined : user.email,
  );
  return Promise.all(rows.map((row) => toShareDto(env, row, now, mayCopyUrl(user, row))));
}

/** Pesan generik bila pengubah (pemegang `manage`, bukan pembagi) memilih bagian cakupan di luar haknya sendiri. */
const SHARE_OUTSIDE_RIGHTS_MESSAGE =
  'Ada bagian cakupan di luar hak akses Anda; pilih hanya yang menjadi hak Anda atau minta pembagi aslinya mengubahnya';

function auditView(title: string, expiresAt: string, scope: ShareScope | null) {
  return {
    title,
    expiresAt,
    range: scope?.range ?? null,
    widgets: scope?.widgets.map((widget) => widget.id) ?? [],
    buCount: scope ? scopeBuIds(scope).length : 0,
    locationFiltered: scope?.locationFiltered ?? false,
  };
}

/**
 * Mengubah tautan buatan manual di tempat (keputusan pemilik 2026-11-25; mengubah aturan "cakupan beku" di spek):
 * judul, rentang, widget, filter, dan masa berlaku diganti penuh, cakupan dibekukan ULANG dengan hak PENGUBAH.
 * Pengubah yang bukan pembagi dan bukan super admin (pemegang `manage`) tidak boleh memilih bagian di luar haknya
 * (`rejectOutsideRights`), jadi tak ada pemotongan diam-diam. Tautan yang dicabut atau terbitan laporan = `CONFLICT`.
 * Token memuat tanggal kedaluwarsanya: memperpanjang masa berlaku melewati tanggal token lama menghasilkan URL BARU
 * (URL lama tetap hanya berlaku sampai tanggalnya semula); memperpendek tidak mengubah URL yang beredar.
 */
export async function updateShare(
  env: Env,
  user: UserContext,
  input: UpdateShareInput,
): Promise<DashboardShareDto> {
  const row = await loadReadableShare(env, user, input.id);
  if (row.report_id !== '') {
    throw appError('CONFLICT', 'Tautan ini diterbitkan laporan terjadwal; ubah lewat laporannya');
  }
  if (row.revoked_at !== '') {
    throw appError('CONFLICT', 'Tautan sudah dicabut dan tidak dapat diubah');
  }
  assertShareInput(input.keepExpiry === true ? { ...input, expiresInDays: 1 } : input);
  const nowMs = nowOf(env);
  const foreign = row.created_by !== user.email && !user.isSuperAdmin;
  const scope: ShareScope = {
    ...freezeContent(
      user,
      input,
      nowMs,
      foreign ? { rejectOutsideRights: SHARE_OUTSIDE_RIGHTS_MESSAGE } : {},
    ),
    range: input.range,
  };
  let expiresAt = row.expires_at;
  if (input.keepExpiry !== true) {
    const expiry = shareExpiry(input, nowMs);
    if (!expiry.ok) {
      throw appError('VALIDATION', 'Input tidak valid', { [expiry.field]: expiry.message });
    }
    expiresAt = new Date(expiry.ms).toISOString();
  }
  if (env.SESSION_SECRET === '') throw appError('UNAVAILABLE', 'Rahasia sesi belum dikonfigurasi');
  shareUrl(env, 'x'); // gagal lebih awal bila APP_ORIGIN kosong
  const now = nowIso(env);
  const title = input.title.trim();
  const next: ShareRow = {
    ...row,
    title,
    scope: JSON.stringify(scope),
    expires_at: expiresAt,
  };
  try {
    await env.DB.batch([
      updateShareStmt(env.DB, row.id, {
        title,
        scope: next.scope,
        expires_at: next.expires_at,
      }),
      updateGuardStmt(env.DB),
      writeAudit(env.DB, {
        ts: now,
        actor: user.email,
        action: 'dashboard.share_update',
        target: `dashboard_share:${row.id}`,
        targetId: row.id,
        before: auditView(row.title, row.expires_at, parseScope(row.scope)),
        after: auditView(title, next.expires_at, scope),
      }),
    ]);
  } catch (error) {
    if (isGuardFailure(error)) {
      throw appError('CONFLICT', 'Tautan sudah dicabut atau berubah; muat ulang lalu coba lagi');
    }
    throw error;
  }
  return toShareDto(env, next, now, true);
}

/** Mencabut tautan (idempoten); milik sendiri, atau milik siapa pun bagi `manage`/super admin. Selain itu `NOT_FOUND`. */
export async function revokeShare(env: Env, user: UserContext, id: string): Promise<{ ok: true }> {
  const row = await loadReadableShare(env, user, id);
  if (row.revoked_at !== '') return { ok: true };
  const now = nowIso(env);
  // Audit hanya bila UPDATE benar-benar mengubah baris (pencabutan serentak tak menulis audit ganda).
  await env.DB.batch([
    revokeShareStmt(env.DB, id, user.email, now),
    env.DB.prepare(
      "INSERT INTO audit_log (ts, actor, action, target, target_id, `before`, `after`) SELECT ?, ?, 'dashboard.share_revoke', ?, ?, ?, ? FROM DUAL WHERE ROW_COUNT() > 0",
    ).bind(
      now,
      user.email,
      `dashboard_share:${id}`,
      id,
      JSON.stringify({ revokedAt: '' }),
      JSON.stringify({ revokedAt: now }),
    ),
  ]);
  return { ok: true };
}
