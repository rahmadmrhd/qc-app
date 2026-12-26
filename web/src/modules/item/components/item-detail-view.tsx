import { formatBuLabel } from '@shared/business-units';
import type { ClFirmwareOptionDto, ItemDto, ItemPostelDto } from '@shared/contract';
import { DetailList, ViewMeta, ViewPage, ViewSection } from '@/components/page/view-page';
import { DeletedBadge } from '@/components/soft-delete/deleted-badge';
import { DeletedBanner } from '@/components/soft-delete/deleted-banner';
import { ActiveStatusBadge } from '@/components/status-badge';
import { Badge } from '@/components/ui/badge';
import { ActivityLog } from '@/modules/activity/components/activity-log';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import { PostelConditionBadge } from '@/modules/postel/components/postel-condition-badge';
import { formatPostelDate } from '@/modules/postel/lib/condition';
import { STICKER_STATUS_LABEL } from '@/modules/sticker/lib/status';
import { AutomaticStickersNote } from './automatic-stickers-note';
import { ImageThumb } from './image-thumb';
import { NoManualBookNote } from './manual-book-note';
import { NoPostelNote } from './no-postel-note';
import { StickerInstructionsView } from './sticker-instructions-view';

export const ITEM_TABS = ['detail', 'gambar', 'stiker', 'manual-postel'] as const;
export type ItemTab = (typeof ITEM_TABS)[number];

export interface ItemDetailViewProps {
  item: ItemDto;
  canEdit: boolean;
  canManage: boolean;
  /** Boleh memulihkan item terhapus (pemegang `manage`). */
  canRestore?: boolean;
  /** Boleh membuka daftar Serial Number (`serial: view`): tautan "Lihat Serial Number item ini". */
  canViewSerial?: boolean;
  statusPending: boolean;
  restorePending?: boolean;
  /** Pilihan firmware milik Merk item untuk label firmware; tanpa ini kode firmware tampil apa adanya. */
  firmwareOptions?: readonly ClFirmwareOptionDto[] | undefined;
  /** Tautan ke View merk / BU; tidak diberikan bila user tak berhak membukanya. */
  openBrandHref?: ((brandId: string) => string) | undefined;
  openBusinessUnitHref?: ((buId: string) => string) | undefined;
  /** Tautan ke konfigurasi QR Manual Book item ini; tidak diberikan bila user tak berhak membukanya. */
  openManualBookHref?: ((designId: string) => string | null) | undefined;
  /**
   * Postel item: `undefined` = user tak boleh melihat Postel (`sticker: view`; bagian disembunyikan, jangan disimpulkan
   * dari `null` karena server juga mengirim `null` bagi yang tak berhak), `null` = belum ada Postel.
   */
  postel?: ItemPostelDto | null | undefined;
  /** Tautan ke halaman Postel; tidak diberikan/`null` bila user tak berhak membukanya. */
  openPostelHref?: ((postelId: string) => string | null) | undefined;
  /** Tab aktif terkendali (search param `tab`). */
  tab?: ItemTab | undefined;
  onTabChange?: ((tab: ItemTab) => void) | undefined;
  onEdit: () => void;
  onToggleStatus: () => void;
  onDelete?: (() => void) | undefined;
  onRestore?: (() => void) | undefined;
}

const textLink = 'text-info-text underline-offset-4 hover:underline';

/** Halaman baca-saja item; QC memakai tab Instruksi Stiker sebagai acuan kerja. */
export function ItemDetailView({
  item,
  canEdit,
  canManage,
  canRestore = false,
  canViewSerial = false,
  statusPending,
  restorePending = false,
  firmwareOptions,
  openBrandHref,
  openBusinessUnitHref,
  openManualBookHref,
  postel,
  openPostelHref,
  tab,
  onTabChange,
  onEdit,
  onToggleStatus,
  onDelete,
  onRestore,
}: ItemDetailViewProps) {
  const deleted = item.deleted !== undefined;
  const postelHref = postel ? (openPostelHref?.(postel.id) ?? null) : null;
  // Merk terhapus: View-nya hanya terbuka bagi pemegang izin Pulihkan (soft delete 4.4).
  const brandHref = item.brandDeleted && !canRestore ? undefined : openBrandHref?.(item.brandId);
  const firmwareLabel =
    item.firmware === ''
      ? ''
      : ((firmwareOptions ?? []).find((o) => o.code === item.firmware)?.label ?? item.firmware);

  // Stiker yang digunakan item: terbawa otomatis (aturan BU) dan dari penanda instruksi, tanpa duplikat.
  const usedStickers = (() => {
    const byId = new Map<string, { id: string; name: string; sources: ('auto' | 'marks')[] }>();
    const add = (id: string, name: string, source: 'auto' | 'marks') => {
      const found = byId.get(id);
      if (found) {
        if (!found.sources.includes(source)) found.sources.push(source);
      } else {
        byId.set(id, { id, name, sources: [source] });
      }
    };
    for (const sticker of item.autoStickers ?? []) add(sticker.id, sticker.name, 'auto');
    for (const mark of [
      ...item.stickerPhotos.flatMap((photo) => photo.marks),
      ...(item.stickerNeeds ?? []),
    ]) {
      for (const sticker of mark.resolved) add(sticker.id, sticker.name, 'marks');
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  })();

  const detailTab = (
    <div className="space-y-6">
      <ViewSection title="Identitas">
        <DetailList
          items={[
            {
              label: 'Merk',
              value: (
                <span className="inline-flex flex-wrap items-center gap-2">
                  {brandHref ? (
                    <a href={brandHref} className={textLink}>
                      {item.brand}
                    </a>
                  ) : (
                    item.brand
                  )}
                  {item.brandDeleted ? <DeletedBadge /> : null}
                </span>
              ),
            },
            { label: 'Tipe', value: item.model },
            {
              label: 'Business Unit',
              value:
                item.businessUnits.length === 0 ? null : (
                  <span className="inline-flex flex-wrap gap-2">
                    {item.businessUnits.map((bu) => {
                      const href = openBusinessUnitHref?.(bu.id);
                      return href ? (
                        <a key={bu.id} href={href} title={bu.name} className={textLink}>
                          {formatBuLabel(bu)}
                        </a>
                      ) : (
                        <Badge key={bu.id} variant="outline" color="primary" title={bu.name}>
                          {formatBuLabel(bu)}
                        </Badge>
                      );
                    })}
                  </span>
                ),
            },
            { label: 'Nama lain', value: item.aliases.join(', ') },
            { label: 'Country lock', value: item.isCountryLock ? 'Ya' : 'Tidak' },
            { label: 'Firmware', value: firmwareLabel, hidden: !item.isCountryLock },
            {
              label: 'Template Form QC',
              hidden: !item.qcFormId,
              value: (
                <span className="inline-flex flex-wrap items-center gap-2">
                  {item.qcFormName ?? item.qcFormId}
                  {item.qcFormDeleted ? <DeletedBadge /> : null}
                </span>
              ),
            },
            {
              label: 'Boleh inject paralel',
              value: item.parallelInject ? 'Ya' : 'Tidak',
              hidden: !item.isCountryLock,
            },
            {
              label: 'Wajib foto bukti',
              value: item.proofRequired ? `Ya (min ${item.proofMin})` : 'Tidak',
            },
            { label: 'Pcs per kardus', value: String(item.boxSize), hidden: item.boxSize <= 0 },
            {
              label: 'Serial per unit',
              value: '2 serial (pasangan)',
              hidden: (item.serialCount ?? 1) !== 2,
            },
          ]}
        />
      </ViewSection>

      <ViewSection title="Kelengkapan aksesoris">
        {item.accessories.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada kelengkapan.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {item.accessories.map((accessory, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: nama kelengkapan boleh sama; urutan tetap
              <li key={index}>{`${accessory.name} ×${accessory.qty}`}</li>
            ))}
          </ul>
        )}
      </ViewSection>

      <ViewSection title="Stiker yang digunakan">
        {usedStickers.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada stiker.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {usedStickers.map((sticker) => (
              <li key={sticker.id} className="flex flex-wrap items-center gap-2">
                <span>{sticker.name}</span>
                {sticker.sources.map((source) => (
                  <span
                    key={source}
                    className="rounded border px-1.5 py-0.5 text-xs text-muted-foreground"
                  >
                    {source === 'auto' ? 'Otomatis' : 'Instruksi'}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        )}
      </ViewSection>

      <ViewSection title="Detail dan spesifikasi">
        {item.detail.trim() === '' ? (
          <p className="text-sm text-muted-foreground">Belum ada detail.</p>
        ) : (
          <MarkdownView source={item.detail} />
        )}
      </ViewSection>
    </div>
  );

  const imagesTab = (
    <ViewSection title="Gambar lampiran">
      {item.attachments.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada gambar.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
          {item.attachments.map((id, index) => (
            <li key={id}>
              <ImageThumb
                id={id}
                alt={`Gambar ${index + 1}`}
                className="aspect-square w-full"
                size={640}
              />
            </li>
          ))}
        </ul>
      )}
    </ViewSection>
  );

  const stickerTab = (
    <div className="space-y-4">
      <AutomaticStickersNote
        stickers={item.autoStickers ?? []}
        hasMarks={
          (item.stickerNeeds?.length ?? 0) > 0 ||
          item.stickerPhotos.some((photo) => photo.marks.length > 0)
        }
      />
      <StickerInstructionsView
        photos={item.stickerPhotos}
        needs={item.stickerNeeds ?? []}
        canEdit={canEdit && !deleted}
        editHref={`/item/${encodeURIComponent(item.id)}/edit`}
        onEdit={onEdit}
        buLabels={Object.fromEntries(item.businessUnits.map((bu) => [bu.id, formatBuLabel(bu)]))}
        multiBu={item.businessUnits.length > 1}
      />
    </div>
  );

  const manualHref = item.manualBook ? openManualBookHref?.(item.manualBook.designId) : null;
  const manualPostelTab = (
    <div className="space-y-6">
      <ViewSection title="Manual Book">
        {item.manualBook === null ? (
          <NoManualBookNote className="text-sm" />
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{item.manualBook.name}</span>
            <Badge variant="outline" color="primary">{`v${item.manualBook.version}`}</Badge>
            <ActiveStatusBadge
              status={item.manualBook.status}
              label={STICKER_STATUS_LABEL[item.manualBook.status]}
            />
            {manualHref ? (
              <a href={manualHref} className={textLink}>
                Buka konfigurasi QR
              </a>
            ) : null}
          </div>
        )}
      </ViewSection>

      {postel === undefined ? (
        // Tanpa `sticker: view` ringkasan Postel disembunyikan (spek 4b butir 10), tetapi keterangan "Belum ada
        // Postel" tampil bagi semua pembaca item seperti Manual Book (keputusan pemilik 2026-11-12).
        item.hasPostel ? null : (
          <ViewSection title="Postel">
            <NoPostelNote className="text-sm" />
          </ViewSection>
        )
      ) : (
        <ViewSection title="Postel">
          {postel === null ? (
            <NoPostelNote className="text-sm" />
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{postel.name}</span>
              <Badge variant="outline" color="primary">
                {postel.number}
              </Badge>
              <span className="text-muted-foreground">
                Berlaku sampai {formatPostelDate(postel.expiresOn)}
              </span>
              <PostelConditionBadge condition={postel.condition} />
              {postelHref ? (
                <a href={postelHref} className={textLink}>
                  Buka Postel
                </a>
              ) : null}
            </div>
          )}
        </ViewSection>
      )}
    </div>
  );

  return (
    <ViewPage
      title={`${item.brand} ${item.model}`}
      badge={deleted ? <DeletedBadge /> : <ActiveStatusBadge status={item.status} />}
      actionItems={
        deleted
          ? [
              {
                id: 'restore',
                action: 'restore',
                primary: true,
                busy: restorePending,
                hidden: !(canRestore && onRestore),
                onSelect: () => onRestore?.(),
              },
            ]
          : [
              {
                id: 'edit',
                action: 'edit',
                label: 'Ubah',
                primary: true,
                hidden: !canEdit,
                onSelect: onEdit,
              },
              {
                id: 'status',
                action: item.status === 'active' ? 'deactivate' : 'activate',
                primary: true,
                busy: statusPending,
                hidden: !canManage,
                onSelect: onToggleStatus,
              },
              {
                id: 'delete',
                action: 'delete',
                hidden: !(canManage && item.status === 'inactive' && onDelete),
                onSelect: () => onDelete?.(),
              },
            ]
      }
      banner={
        item.deleted ? (
          <DeletedBanner
            info={item.deleted}
            canRestore={canRestore}
            {...(onRestore ? { onRestore } : {})}
            restoring={restorePending}
          />
        ) : null
      }
      tabs={[
        { id: 'detail', label: 'Detail', content: detailTab },
        { id: 'gambar', label: 'Gambar', content: imagesTab },
        { id: 'stiker', label: 'Instruksi Stiker', content: stickerTab },
        { id: 'manual-postel', label: 'Manual Book & Postel', content: manualPostelTab },
      ]}
      {...(tab ? { tab } : {})}
      onTabChange={(id) => onTabChange?.(id as ItemTab)}
      aside={
        <>
          <ViewMeta
            createdAt={item.createdAt}
            updatedBy={item.updatedBy}
            updatedAt={item.updatedAt}
            links={
              canViewSerial
                ? [
                    {
                      label: 'Lihat Serial Number item ini',
                      to: '/serial',
                      search: { item: item.id, itemLabel: `${item.brand} ${item.model}` },
                    },
                  ]
                : []
            }
          />
          <ActivityLog kind="item" id={item.id} createdAt={item.createdAt} />
        </>
      }
    />
  );
}
