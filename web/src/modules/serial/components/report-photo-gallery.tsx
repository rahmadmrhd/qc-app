import { MAX_IMAGE_BYTES } from '@shared/files';
import { SERIAL_REPORT_LIMITS } from '@shared/serials';
import { ImagePlus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  AttachmentView,
  FileDialog,
  type RejectedFile,
  RejectedList,
} from '@/components/file-dialog';
import { useBackgroundUploads } from '@/components/file-dialog/use-background-uploads';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { createImageFileSource } from '@/modules/files/file-source';
import { useFileUrl } from '@/modules/files/queries';

const reportGallerySource = createImageFileSource({ key: 'serial-report-photos' });

export interface ReportGalleryUnitPhotos {
  key: string;
  serial: string;
  itemLabel: string;
  photoIds: readonly string[];
  /** Jika true, tombol hapus pada foto unit ini muncul dan menghapus dari baris unit tersebut. */
  editable?: boolean;
}

export interface ReportPhotoGalleryProps {
  reportPhotoIds: readonly string[];
  unitPhotos: readonly ReportGalleryUnitPhotos[];
  canEditGlobal?: boolean;
  onReportPhotoIdsChange?: (next: string[]) => void;
  onRemoveUnitPhoto?: (unitKey: string, photoId: string) => void;
  onBusyChange?: (busy: boolean) => void;
  maxGlobalPhotos?: number;
  /** Mode publik memakai resolver URL bertoken alih-alih `/api/v1/files`. */
  publicFileUrl?: (fileId: string) => string;
}

interface GalleryItem {
  key: string;
  id: string;
  scope: 'global' | 'unit';
  badge: string;
  /** Isi tooltip: Tipe + SN (foto unit) atau "Foto laporan" (foto global). */
  tip: PhotoTip;
  unitKey?: string;
  removable: boolean;
}

type PhotoTip = { kind: 'report' } | { kind: 'unit'; itemLabel: string; serial: string };

function AuthenticatedThumb({
  id,
  badge,
  tip,
  removable,
  onOpen,
  onRemove,
}: {
  id: string;
  badge: string;
  tip: PhotoTip;
  removable: boolean;
  onOpen: () => void;
  onRemove?: () => void;
}) {
  const { url, isLoading } = useFileUrl(id, 320);
  return (
    <ThumbFrame
      url={url}
      isLoading={isLoading}
      badge={badge}
      tip={tip}
      removable={removable}
      onOpen={onOpen}
      onRemove={onRemove}
    />
  );
}

function PublicThumb({
  url,
  badge,
  tip,
  onOpen,
}: {
  url: string;
  badge: string;
  tip: PhotoTip;
  onOpen: () => void;
}) {
  return (
    <ThumbFrame
      url={url}
      isLoading={false}
      badge={badge}
      tip={tip}
      removable={false}
      onOpen={onOpen}
    />
  );
}

function ThumbFrame({
  url,
  isLoading,
  badge,
  tip,
  removable,
  onOpen,
  onRemove,
}: {
  url: string | null;
  isLoading: boolean;
  badge: string;
  tip: PhotoTip;
  removable: boolean;
  onOpen: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className="group relative flex flex-col overflow-hidden rounded-lg border bg-card">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onOpen}
            aria-label={`Lihat foto ${badge}`}
            className="relative aspect-square w-full overflow-hidden bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {isLoading ? (
              <div className="h-full w-full animate-pulse bg-muted" />
            ) : url ? (
              <img src={url} alt={badge} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                Tidak tersedia
              </div>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent>
          {tip.kind === 'report' ? (
            'Foto laporan'
          ) : (
            <span className="block">
              {tip.itemLabel ? <span className="block">Tipe: {tip.itemLabel}</span> : null}
              <span className="block font-mono">SN: {tip.serial}</span>
            </span>
          )}
        </TooltipContent>
      </Tooltip>
      <div className="flex items-center justify-between gap-1 border-t px-2 py-1 text-[11px]">
        <span className="truncate font-medium text-muted-foreground">{badge}</span>
        {removable ? (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Hapus foto ${badge}`}
            className="rounded p-0.5 text-destructive-text hover:bg-destructive/10"
          >
            <Trash2 className="size-3" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

function LightboxImage({ id, publicUrl }: { id: string; publicUrl?: string }) {
  const auth = useFileUrl(publicUrl ? '' : id);
  const url = publicUrl ?? auth.url;
  if (!publicUrl && auth.isLoading) {
    return <div className="h-64 w-full animate-pulse rounded bg-muted" />;
  }
  if (!url) return <p className="text-sm text-muted-foreground">Gambar tidak tersedia.</p>;
  return (
    <img
      src={url}
      alt="Pratinjau foto"
      className="max-h-[75vh] w-auto max-w-full rounded object-contain"
    />
  );
}

/**
 * Galeri terpadu Laporan Rusak banyak unit: menggabungkan foto induk LP (`owner_type = 'serialreport'`, maks. 10)
 * dan seluruh foto per baris unit (`Tipe · Serial`), sinkron dua arah saat foto ditambah atau dihapus.
 */
export function ReportPhotoGallery({
  reportPhotoIds,
  unitPhotos,
  canEditGlobal = false,
  onReportPhotoIdsChange,
  onRemoveUnitPhoto,
  onBusyChange,
  maxGlobalPhotos = SERIAL_REPORT_LIMITS.reportPhotosMax,
  publicFileUrl,
}: ReportPhotoGalleryProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [rejected, setRejected] = useState<RejectedFile[]>([]);
  const [preview, setPreview] = useState<GalleryItem | null>(null);
  const mountedRef = useRef(true);
  const idsRef = useRef(reportPhotoIds);
  idsRef.current = reportPhotoIds;
  const onChangeRef = useRef(onReportPhotoIdsChange);
  onChangeRef.current = onReportPhotoIdsChange;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const uploads = useBackgroundUploads({
    source: reportGallerySource,
    concurrency: 2,
    onUploaded: (_owner, item) => {
      if (!mountedRef.current) return false;
      const cur = idsRef.current;
      if (cur.length >= maxGlobalPhotos || cur.includes(item.id)) return false;
      const next = [...cur, item.id];
      idsRef.current = next;
      onChangeRef.current?.(next);
      return true;
    },
  });
  const own = uploads.forOwner('report-global');
  useEffect(() => {
    onBusyChange?.(own.blocking);
  }, [own.blocking, onBusyChange]);

  const items: GalleryItem[] = [
    ...reportPhotoIds.map(
      (id): GalleryItem => ({
        key: `global:${id}`,
        id,
        scope: 'global',
        badge: 'Laporan',
        tip: { kind: 'report' },
        removable: canEditGlobal && Boolean(onReportPhotoIdsChange),
      }),
    ),
    ...unitPhotos.flatMap((u) =>
      u.photoIds.map(
        (id): GalleryItem => ({
          key: `unit:${u.key}:${id}`,
          id,
          scope: 'unit',
          badge: `${u.itemLabel ? `${u.itemLabel} · ` : ''}${u.serial}`,
          tip: { kind: 'unit', itemLabel: u.itemLabel, serial: u.serial },
          unitKey: u.key,
          removable: Boolean(u.editable && onRemoveUnitPhoto),
        }),
      ),
    ),
  ];

  const room = Math.max(
    0,
    maxGlobalPhotos -
      reportPhotoIds.length -
      own.entries.filter((e) => e.phase !== 'failed').length,
  );

  return (
    <section aria-label="Galeri foto laporan" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-muted-foreground">Galeri foto</h3>
          <Badge variant="soft" color="secondary">
            {items.length}
          </Badge>
        </div>
        {canEditGlobal && onReportPhotoIdsChange ? (
          <Button
            type="button"
            size="sm"
            color="primary"
            variant="outline"
            disabled={room <= 0}
            title={`Foto laporan ${reportPhotoIds.length}/${maxGlobalPhotos}`}
            onClick={() => setPickerOpen(true)}
          >
            <ImagePlus className="mr-1.5 size-4" aria-hidden="true" />
            Tambah foto
          </Button>
        ) : null}
      </div>

      {items.length > 0 ? (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8">
          {items.map((item) =>
            publicFileUrl ? (
              <PublicThumb
                key={item.key}
                url={publicFileUrl(item.id)}
                badge={item.badge}
                tip={item.tip}
                onOpen={() => setPreview(item)}
              />
            ) : (
              <AuthenticatedThumb
                key={item.key}
                id={item.id}
                badge={item.badge}
                tip={item.tip}
                removable={item.removable}
                onOpen={() => setPreview(item)}
                onRemove={() => {
                  if (item.scope === 'global') {
                    onReportPhotoIdsChange?.(reportPhotoIds.filter((x) => x !== item.id));
                  } else if (item.unitKey) {
                    onRemoveUnitPhoto?.(item.unitKey, item.id);
                  }
                }}
              />
            ),
          )}
        </div>
      ) : (
        <p className="rounded-md border border-dashed py-6 text-center text-xs text-muted-foreground">
          Belum ada foto terlampir.
        </p>
      )}

      <RejectedList items={rejected} onClear={() => setRejected([])} />
      <AttachmentView
        items={[]}
        pending={own.entries}
        layout="list"
        label="foto laporan"
        onRetry={own.retry}
        onCancel={own.remove}
      />

      {pickerOpen ? (
        <FileDialog
          open
          onOpenChange={setPickerOpen}
          source={reportGallerySource}
          mode="multiple"
          accept={['image']}
          maxBytes={MAX_IMAGE_BYTES}
          maxFiles={Math.max(1, room)}
          showLibrary={false}
          hideNames
          title="Tambah foto laporan"
          confirmLabel="Unggah"
          onConfirm={(result) => {
            setRejected([]);
            own.add(result.files);
          }}
        />
      ) : null}

      {preview ? (
        <Dialog open onOpenChange={(o) => !o && setPreview(null)}>
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle className="truncate pr-8 text-sm">{preview.badge}</DialogTitle>
            </DialogHeader>
            <div className="flex justify-center">
              <LightboxImage
                id={preview.id}
                publicUrl={publicFileUrl ? publicFileUrl(preview.id) : undefined}
              />
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}
