import { MAX_IMAGE_BYTES } from '@shared/files';
import { SERIAL_REPORT_LIMITS } from '@shared/serials';
import { ImagePlus, Trash2 } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  AttachmentView,
  FileDialog,
  type RejectedFile,
  RejectedList,
} from '@/components/file-dialog';
import { useBackgroundUploads } from '@/components/file-dialog/use-background-uploads';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { ImageViewer } from '@/components/image-viewer/image-viewer';
import { Button } from '@/components/ui/button';
import { createImageFileSource } from '@/modules/files/file-source';
import { fileViewerSource } from '@/modules/files/file-viewer-source';
import { useFileUrl } from '@/modules/files/queries';
import { serialLabel } from '../lib/labels';

const unitPhotoSource = createImageFileSource({ key: 'serial-unit-photos' });
const FORM_ID = 'serial-unit-photo-form';

function PhotoRow({
  id,
  onRemove,
  onOpen,
  disabled,
}: {
  onOpen: () => void;
  id: string;
  onRemove: () => void;
  disabled: boolean;
}) {
  const { url, isLoading } = useFileUrl(id, 320);
  return (
    <div className="group relative aspect-square overflow-hidden rounded-md border bg-muted/30">
      {isLoading ? (
        <div className="h-full w-full animate-pulse bg-muted" />
      ) : url ? (
        <button type="button" aria-label="Lihat foto unit" onClick={onOpen} className="size-full">
          <img src={url} alt="Foto unit" className="h-full w-full object-cover" />
        </button>
      ) : (
        <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
          Gagal
        </div>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={onRemove}
        aria-label="Hapus foto unit"
        className="absolute right-1 top-1 rounded bg-background/85 p-1 text-destructive-text shadow hover:bg-background"
      >
        <Trash2 className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

export interface UnitPhotoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serial: string;
  serial2?: string | null;
  itemLabel: string;
  initialPhotoIds: readonly string[];
  busy?: boolean;
  maxPhotos?: number;
  onSave: (photoIds: string[]) => void | Promise<void>;
}

/** Dialog lampiran foto khusus satu unit (maks. 5 foto, diunggah lewat `FileDialog`). */
export function UnitPhotoDialog({
  open,
  onOpenChange,
  serial,
  serial2,
  itemLabel,
  initialPhotoIds,
  busy = false,
  maxPhotos = SERIAL_REPORT_LIMITS.unitPhotosMax,
  onSave,
}: UnitPhotoDialogProps) {
  const [photoIds, setPhotoIds] = useState<string[]>([...initialPhotoIds]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const [rejected, setRejected] = useState<RejectedFile[]>([]);
  const mountedRef = useRef(true);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setPhotoIds([...initialPhotoIds]);
      setRejected([]);
    }
    wasOpenRef.current = open;
  }, [open, initialPhotoIds]);

  const uploads = useBackgroundUploads({
    source: unitPhotoSource,
    concurrency: 2,
    onUploaded: (_owner, item) => {
      if (!mountedRef.current) return false;
      setPhotoIds((prev) =>
        prev.length >= maxPhotos || prev.includes(item.id) ? prev : [...prev, item.id],
      );
      return true;
    },
  });
  const own = uploads.forOwner('unit-photos');
  const room = Math.max(
    0,
    maxPhotos - photoIds.length - own.entries.filter((e) => e.phase !== 'failed').length,
  );

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    try {
      await onSave(photoIds);
      onOpenChange(false);
    } catch {
      // Galat sudah ditangani pemanggil; dialog tetap terbuka agar foto terunggah tidak hilang.
    }
  }

  return (
    <>
      <FormDialogShell
        open={open}
        onOpenChange={onOpenChange}
        formId={FORM_ID}
        size="md"
        title={`Foto unit · ${serialLabel({ serial, serial2 })}`}
        description={`${itemLabel ? `${itemLabel} — ` : ''}maksimal ${maxPhotos} foto (${photoIds.length}/${maxPhotos})`}
        submitting={busy}
        submitLabel={own.busy ? 'Mengunggah…' : 'Simpan foto'}
        submitDisabled={busy || own.blocking}
      >
        <form id={FORM_ID} onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              Foto unit tersinkron dengan galeri laporan.
            </span>
            <Button
              type="button"
              size="sm"
              color="secondary"
              variant="outline"
              disabled={busy || room <= 0}
              onClick={() => setPickerOpen(true)}
            >
              <ImagePlus className="mr-1.5 size-4" aria-hidden="true" />
              Lampirkan foto
            </Button>
          </div>
          {photoIds.length > 0 ? (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {photoIds.map((id) => (
                <PhotoRow
                  key={id}
                  id={id}
                  disabled={busy}
                  onOpen={() => setViewing(id)}
                  onRemove={() => setPhotoIds((prev) => prev.filter((x) => x !== id))}
                />
              ))}
            </div>
          ) : (
            <p className="rounded-md border border-dashed py-6 text-center text-xs text-muted-foreground">
              Belum ada foto terlampir pada unit ini.
            </p>
          )}
          <RejectedList items={rejected} onClear={() => setRejected([])} />
          <AttachmentView
            items={[]}
            pending={own.entries}
            layout="list"
            label="foto unit"
            onRetry={own.retry}
            onCancel={own.remove}
          />
        </form>
      </FormDialogShell>
      <ImageViewer
        items={photoIds.map((id, index) => ({
          key: id,
          title: `Foto unit ${index + 1}`,
          ...fileViewerSource(id),
        }))}
        activeKey={viewing}
        onActiveKeyChange={setViewing}
      />
      {pickerOpen ? (
        <FileDialog
          open
          onOpenChange={setPickerOpen}
          source={unitPhotoSource}
          mode="multiple"
          accept={['image']}
          maxBytes={MAX_IMAGE_BYTES}
          maxFiles={Math.max(1, room)}
          showLibrary={false}
          hideNames
          title={`Lampirkan foto · ${serialLabel({ serial, serial2 })}`}
          confirmLabel="Unggah"
          onConfirm={(result) => {
            setRejected([]);
            own.add(result.files);
          }}
        />
      ) : null}
    </>
  );
}
