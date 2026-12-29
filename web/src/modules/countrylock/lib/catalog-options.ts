// Adaptor katalog offline desktop -> opsi Serial Number (`RecordPage`, `ItemBuField`, `RowEditDialog`, `QcFormDialog`).
// Saat jaringan mati atau server tak terjangkau di aplikasi desktop, dialog Catat Serial Number memakai potret katalog
// tersinkron (termasuk definisi Form QC di `catalog.qcForms`) sehingga Tipe berform dapat diisi dan disimpan ke draft
// SQLite lokal tanpa server. Tanpa katalog tersinkron, tidak ada fallback offline.

import type {
  ApplicableStickerDto,
  SerialItemOptionDto,
  SerialItemOptionsPageDto,
  SerialItemQcFormDto,
  SerialLocationOptionDto,
} from '@shared/contract';
import type { CatalogItemDto, CatalogQcFormDto, DesktopCatalogDto } from '@shared/desktop-catalog';
import { normalizeKey, normalizeModelKey } from '@shared/items';
import {
  type DefaultError,
  type DefaultedQueryObserverOptions,
  QueryClient,
  type QueryKey,
  type QueryObserverOptions,
} from '@tanstack/react-query';
import { ApiError } from '@/lib/api/api-error';

const DEFAULT_ITEM_LIMIT = 20;

/** Definisi Form QC offline untuk `formId` dari potret katalog; `undefined` bila tak ada di daftar. */
export function catalogQcFormOf(
  catalog: DesktopCatalogDto,
  formId: string | undefined,
): SerialItemQcFormDto | undefined {
  if (!formId) return undefined;
  const form = catalog.qcForms?.find((entry) => entry.id === formId);
  if (!form) return undefined;
  return {
    formId: form.id,
    name: form.name,
    versionId: form.versionId,
    version: form.version,
    fields: form.fields,
  };
}

/** Mengubah satu item katalog desktop menjadi `SerialItemOptionDto` untuk pemilih Item `RecordPage`. */
export function catalogItemToOption(
  item: CatalogItemDto,
  formsById: ReadonlyMap<string, CatalogQcFormDto>,
): SerialItemOptionDto {
  const form = item.qcFormId ? formsById.get(item.qcFormId) : undefined;
  return {
    id: item.id,
    label: `${item.brand} ${item.model}`.trim(),
    buIds: item.businessUnits.map((bu) => bu.id),
    buOptions: item.businessUnits.map((bu) => ({ id: bu.id, code: bu.code, name: bu.name })),
    proofRequired: item.proofRequired ?? false,
    proofMin: item.proofMin ?? 1,
    ...(item.serialCount === 2 ? { serialCount: 2 as const } : {}),
    ...(form
      ? {
          qcForm: {
            formId: form.id,
            name: form.name,
            versionId: form.versionId,
            version: form.version,
            fields: form.fields,
          },
        }
      : {}),
  };
}

function formsMapOf(catalog: DesktopCatalogDto): Map<string, CatalogQcFormDto> {
  return new Map((catalog.qcForms ?? []).map((form) => [form.id, form]));
}

function compactModel(text: string): string {
  return normalizeModelKey(text).replace(/\s+/g, '');
}

function matchesItemQuery(item: CatalogItemDto, query: string): boolean {
  const key = normalizeKey(query);
  const modelKey = normalizeModelKey(query);
  const compact = compactModel(query);
  if (key === '' && modelKey === '') return true;
  const label = `${item.brand} ${item.model}`;
  if (key !== '' && normalizeKey(label).includes(key)) return true;
  if (modelKey !== '' && normalizeModelKey(item.model).includes(modelKey)) return true;
  if (compact !== '' && compactModel(label).includes(compact)) return true;
  return item.aliases.some(
    (alias) =>
      (key !== '' && normalizeKey(alias).includes(key)) ||
      (modelKey !== '' && normalizeModelKey(alias).includes(modelKey)) ||
      (compact !== '' && compactModel(alias).includes(compact)),
  );
}

/** Opsi Item dari katalog offline (mendukung pencarian merk, model, dan nama lain). */
export function catalogItemOptions(
  catalog: DesktopCatalogDto,
  query = '',
  limit = DEFAULT_ITEM_LIMIT,
): SerialItemOptionsPageDto {
  const formsById = formsMapOf(catalog);
  const matched = catalog.items
    .filter((item) => matchesItemQuery(item, query))
    .slice(0, limit)
    .map((item) => catalogItemToOption(item, formsById));
  return { items: matched, nextCursor: null };
}

/** Opsi Item menurut daftar id dari katalog offline (dipakai `RowEditDialog` untuk memuat definisi form). */
export function catalogItemsById(
  catalog: DesktopCatalogDto,
  ids: readonly string[],
): SerialItemOptionsPageDto {
  const wanted = new Set(ids);
  const formsById = formsMapOf(catalog);
  const items = catalog.items
    .filter((item) => wanted.has(item.id))
    .map((item) => catalogItemToOption(item, formsById));
  return { items, nextCursor: null };
}

/** Opsi Business Unit aktif dari katalog offline; `undefined` pada katalog lama tanpa daftar BU. */
export function catalogBuOptions(
  catalog: DesktopCatalogDto,
): { businessUnits: { id: string; code: string; name: string }[] } | undefined {
  if (catalog.businessUnits === undefined) return undefined;
  return {
    businessUnits: catalog.businessUnits.map((bu) => ({
      id: bu.id,
      code: bu.code,
      name: bu.name,
    })),
  };
}

/** Opsi Lokasi aktif dari katalog offline; `undefined` pada katalog lama tanpa daftar lokasi. */
export function catalogLocationOptions(
  catalog: DesktopCatalogDto,
): { locations: SerialLocationOptionDto[] } | undefined {
  if (catalog.locations === undefined) return undefined;
  return {
    locations: catalog.locations.map((loc) => ({
      id: loc.id,
      code: loc.code,
      name: loc.name,
    })),
  };
}

/** Stiker yang berlaku bagi `itemId` dari katalog offline (sudah diselesaikan server saat potret dibangun). */
export function catalogStickerOptions(
  catalog: DesktopCatalogDto,
  itemId: string,
): { stickers: ApplicableStickerDto[] } {
  const item = catalog.items.find((entry) => entry.id === itemId);
  if (!item) return { stickers: [] };
  const byId = new Map(catalog.stickers.map((sticker) => [sticker.id, sticker]));
  const typesById = new Map(catalog.stickerTypes.map((type) => [type.id, type]));
  const stickers: ApplicableStickerDto[] = [];
  for (const id of item.stickerIds) {
    const sticker = byId.get(id);
    if (!sticker) continue;
    stickers.push({
      id: sticker.id,
      name: sticker.name,
      alias: sticker.alias,
      typeName: typesById.get(sticker.typeId)?.name ?? '',
      defaultQty: 1,
    });
  }
  return { stickers };
}

/**
 * Jawaban offline untuk query opsi `RecordPage` menurut `queryKey` (`serialKeys.*`); `undefined` untuk query lain
 * (mis. `lookupMany` atau `list`, yang tetap harus menghubungi server).
 */
export function offlineSerialQueryResult(
  catalog: DesktopCatalogDto,
  queryKey: readonly unknown[],
): unknown | undefined {
  if (queryKey[0] !== 'serial') return undefined;
  const kind = queryKey[1];
  if (kind === 'itemOptions' && typeof queryKey[2] === 'string') {
    return catalogItemOptions(catalog, queryKey[2]);
  }
  if (kind === 'itemsById' && Array.isArray(queryKey[2])) {
    return catalogItemsById(
      catalog,
      queryKey[2].filter((entry): entry is string => typeof entry === 'string'),
    );
  }
  if (kind === 'buOptions') return catalogBuOptions(catalog);
  if (kind === 'locationOptions') return catalogLocationOptions(catalog);
  if (kind === 'stickerOptions' && typeof queryKey[2] === 'string') {
    return catalogStickerOptions(catalog, queryKey[2]);
  }
  return undefined;
}

function isOfflineCatalogKey(queryKey: readonly unknown[]): boolean {
  if (queryKey[0] !== 'serial') return false;
  return (
    queryKey[1] === 'itemOptions' ||
    queryKey[1] === 'itemsById' ||
    queryKey[1] === 'buOptions' ||
    queryKey[1] === 'locationOptions' ||
    queryKey[1] === 'stickerOptions'
  );
}

function isUnavailableError(error: unknown): boolean {
  if (error instanceof ApiError) return error.code === 'UNAVAILABLE';
  return error instanceof TypeError;
}

/**
 * Pembungkus `QueryClient` untuk `RecordDialog` desktop: berbagi cache dan mutasi dengan `parent`, tetapi saat jaringan
 * mati atau server menjawab `UNAVAILABLE`, query opsi (`itemOptions`, `itemsById`, `buOptions`, `locationOptions`,
 * `stickerOptions`) jatuh ke potret katalog offline terbaru. Data fallback langsung ditandai basi (`refetchType: 'none'`)
 * agar saat jaringan pulih atau halaman `/serial/new` dibuka, daftar utuh tetap diambil dari server.
 */
export class OfflineCatalogQueryClient extends QueryClient {
  constructor(
    private readonly parent: QueryClient,
    private readonly getCatalog: () => DesktopCatalogDto | null,
  ) {
    super({
      queryCache: parent.getQueryCache(),
      mutationCache: parent.getMutationCache(),
      defaultOptions: parent.getDefaultOptions(),
    });
  }

  override defaultQueryOptions<
    TQueryFnData = unknown,
    TError = DefaultError,
    TData = TQueryFnData,
    TQueryData = TQueryFnData,
    TQueryKey extends QueryKey = QueryKey,
    TPageParam = never,
  >(
    options:
      | QueryObserverOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey, TPageParam>
      | DefaultedQueryObserverOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey>,
  ): DefaultedQueryObserverOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey> {
    if ('_defaulted' in options && options._defaulted) {
      return super.defaultQueryOptions(options);
    }
    const defaulted = super.defaultQueryOptions(options);
    if (!isOfflineCatalogKey(defaulted.queryKey) || typeof defaulted.queryFn !== 'function') {
      return defaulted;
    }
    const origFn = defaulted.queryFn;
    const markFallback = (queryKey: QueryKey) => {
      queueMicrotask(() => {
        void this.parent.invalidateQueries({ queryKey, exact: true, refetchType: 'none' });
      });
    };
    return {
      ...defaulted,
      networkMode: 'always',
      refetchOnReconnect: true,
      retry: false,
      queryFn: async (ctx) => {
        const current = this.getCatalog();
        if (typeof navigator !== 'undefined' && navigator.onLine === false && current !== null) {
          const offline = offlineSerialQueryResult(current, ctx.queryKey);
          if (offline !== undefined) {
            markFallback(ctx.queryKey);
            return offline as TQueryFnData;
          }
        }
        try {
          return await origFn(ctx);
        } catch (error) {
          const latest = this.getCatalog();
          if (latest !== null && isUnavailableError(error)) {
            const offline = offlineSerialQueryResult(latest, ctx.queryKey);
            if (offline !== undefined) {
              markFallback(ctx.queryKey);
              return offline as TQueryFnData;
            }
          }
          throw error;
        }
      },
    };
  }
}
