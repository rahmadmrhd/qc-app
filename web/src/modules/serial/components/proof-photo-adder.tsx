import { MAX_IMAGE_BYTES } from '@shared/files';
import { Camera, ChevronDown, Upload } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import {
  FileDialog,
  type FileDialogResult,
  type FilePickerHandle,
  FilePickerInput,
  type RejectedFile,
} from '@/components/file-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { proofSource } from '../lib/proof-source';
import type { StampPreviewInput } from '../lib/stamp-preview';
import { proofCameraStamp } from './stamp-preview';

/** Pemicu yang diberikan `ProofPhotoAdder` kepada tombol-tombol pemanggil. */
export interface PhotoAddTriggers {
  /** Langsung membuka kamera (dialog kamera), tanpa langkah perantara. */
  camera: () => void;
  /** Langsung membuka dialog buka berkas milik sistem. */
  upload: () => void;
  /** Membuka dialog Foto bukti dengan berkas awal (seret-lepas). */
  openFiles: (files: File[], rejected: RejectedFile[]) => void;
  disabled: boolean;
}

export interface ProofPhotoAdderProps {
  /** Sisa tempat foto (maks. dikurangi yang selesai dan yang sedang diunggah). */
  room: number;
  disabled?: boolean;
  stamp?: StampPreviewInput | undefined;
  /** Berkas yang dikonfirmasi pengguna di dialog Foto bukti; pemanggil mengantrekannya ke unggahan latar. */
  onAdd: (files: FileDialogResult['files']) => void;
  children: (triggers: PhotoAddTriggers) => ReactNode;
}

interface DialogState {
  open: boolean;
  files: File[];
  rejected: RejectedFile[];
  camera: boolean;
}

const CLOSED: DialogState = { open: false, files: [], rejected: [], camera: false };

/**
 * Pemilik dialog Foto bukti dan pemilih berkas untuk tombol tambah foto: pemanggil hanya merangkai tombol (dropdown,
 * dua tombol, dsb.) lewat `children`. "Kamera" membuka dialog kamera langsung (`FileDialog autoStart`); "Upload"
 * membuka dialog berkas sistem di handler klik itu sendiri (gestur pengguna), lalu hasilnya masuk ke dialog Foto bukti
 * untuk dikonfirmasi (jenis berkas dan ukuran diperiksa di sana).
 */
export function ProofPhotoAdder({ room, disabled, stamp, onAdd, children }: ProofPhotoAdderProps) {
  const [dialog, setDialog] = useState<DialogState>(CLOSED);
  const pickerRef = useRef<FilePickerHandle>(null);
  const blocked = Boolean(disabled) || room <= 0;

  const triggers: PhotoAddTriggers = {
    disabled: blocked,
    camera: () => {
      if (!blocked) setDialog({ open: true, files: [], rejected: [], camera: true });
    },
    upload: () => {
      if (!blocked) pickerRef.current?.open();
    },
    openFiles: (files, rejected) => {
      if (!blocked) setDialog({ open: true, files, rejected, camera: false });
    },
  };

  return (
    <>
      {children(triggers)}
      <FilePickerInput
        ref={pickerRef}
        multiple
        accept={proofSource.mimeTypes}
        testId="proof-upload-input"
        onFiles={(files, rejected) => setDialog({ open: true, files, rejected, camera: false })}
      />
      {/* Di luar zona seret-lepas pemanggil: event React dari portal dialog tak boleh menggelembung ke zonanya. */}
      {dialog.open ? (
        <FileDialog
          open
          onOpenChange={(open) => {
            if (!open) setDialog(CLOSED);
          }}
          source={proofSource}
          mode="multiple"
          accept={['image']}
          maxBytes={MAX_IMAGE_BYTES}
          maxFiles={Math.max(1, room)}
          hideNames
          title="Foto bukti"
          confirmLabel="Tambahkan"
          camera={stamp ? { stamp: proofCameraStamp(stamp) } : true}
          {...(dialog.camera ? { autoStart: 'camera' as const } : {})}
          initialFiles={dialog.files.length > 0 ? dialog.files : undefined}
          initialRejected={dialog.rejected.length > 0 ? dialog.rejected : undefined}
          onConfirm={(result) => onAdd(result.files)}
        />
      ) : null}
    </>
  );
}

/** Dua tombol sejajar: Upload (dialog berkas) dan Kamera (dialog kamera), masing-masing langsung ke tujuannya. */
export function PhotoAddButtons({
  triggers,
  size = 'sm',
}: {
  triggers: PhotoAddTriggers;
  size?: 'sm' | 'default';
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        color="primary"
        size={size}
        disabled={triggers.disabled}
        onClick={triggers.upload}
      >
        <Upload aria-hidden />
        Upload
      </Button>
      <Button
        type="button"
        variant="outline"
        color="primary"
        size={size}
        disabled={triggers.disabled}
        onClick={triggers.camera}
      >
        <Camera aria-hidden />
        Ambil
      </Button>
    </div>
  );
}

/** Satu tombol "Tambah foto" berupa dropdown pilihan Ambil (kamera) atau Upload (berkas). */
export function PhotoAddMenu({
  triggers,
  label = 'Tambah foto',
  size = 'default',
  className,
}: {
  triggers: PhotoAddTriggers;
  label?: string;
  size?: 'sm' | 'lg' | 'default';
  className?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          color="primary"
          size={size}
          disabled={triggers.disabled}
          {...(className ? { className } : {})}
        >
          <Camera aria-hidden />
          {label}
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={triggers.camera}>
          <Camera aria-hidden />
          Ambil foto
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={triggers.upload}>
          <Upload aria-hidden />
          Upload dari berkas
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
