import { MAX_IMAGE_BYTES } from '@shared/files';
import { ImagePlus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  AttachmentView,
  FileDialog,
  FileDropZone,
  type RejectedFile,
} from '@/components/file-dialog';
import { useBackgroundUploads } from '@/components/file-dialog/use-background-uploads';
import { Button } from '@/components/ui/button';
import { logoFileSource } from '@/modules/files/file-source';
import { BuLogo } from './bu-logo';

const OWNER = 'bu-logo';

interface DialogState {
  files: File[];
  rejected: RejectedFile[];
}

/** Logo BU (opsional): dialog lampiran lalu diunggah di latar; `onBusyChange` menahan Simpan selama belum selesai. */
export function BuLogoField({
  value,
  onChange,
  onBusyChange,
}: {
  value: string;
  onChange: (fileId: string) => void;
  onBusyChange?: ((busy: boolean) => void) | undefined;
}) {
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const uploads = useBackgroundUploads({
    source: logoFileSource,
    onUploaded: (_owner, item) => {
      onChange(item.id);
      return true;
    },
  });
  const own = uploads.forOwner(OWNER);
  const busy = own.blocking;
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;
  useEffect(() => {
    onBusyChangeRef.current?.(busy);
    return () => onBusyChangeRef.current?.(false);
  }, [busy]);

  return (
    <div className="space-y-1.5">
      <span className="text-sm font-medium">Logo</span>
      <FileDropZone
        accept={logoFileSource.mimeTypes}
        disabled={busy}
        onFiles={(files, rejected) => {
          if (files.length > 0 || rejected.length > 0) setDialog({ files, rejected });
        }}
        className="flex flex-wrap items-center gap-2"
      >
        {value ? <BuLogo id={value} alt="Logo BU" /> : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          color="primary"
          disabled={busy}
          onClick={() => setDialog({ files: [], rejected: [] })}
        >
          <ImagePlus aria-hidden="true" />
          {value ? 'Ganti logo' : 'Pilih logo'}
        </Button>
        {value ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            color="primary"
            aria-label="Hapus logo"
            disabled={busy}
            onClick={() => onChange('')}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        ) : null}
        <AttachmentView
          items={[]}
          pending={own.entries}
          layout="grid"
          label="logo"
          onRetry={own.retry}
          onCancel={own.remove}
        />
      </FileDropZone>
      <p className="text-xs text-muted-foreground">
        Dipakai di tengah QR Manual Book milik BU ini. Gambar dikecilkan otomatis.
      </p>
      {dialog ? (
        <FileDialog
          open
          onOpenChange={(open) => {
            if (!open) setDialog(null);
          }}
          source={logoFileSource}
          mode="single"
          accept={['image']}
          maxBytes={MAX_IMAGE_BYTES}
          initialFiles={dialog.files.length > 0 ? dialog.files : undefined}
          initialRejected={dialog.rejected.length > 0 ? dialog.rejected : undefined}
          title="Pilih logo"
          hideNames
          onConfirm={(result) => {
            // Percobaan baru menggantikan entri gagal sebelumnya.
            uploads.cancelOwner(OWNER);
            own.add(result.files);
          }}
        />
      ) : null}
    </div>
  );
}
