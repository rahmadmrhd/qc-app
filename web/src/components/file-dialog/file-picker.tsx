import { type ReactNode, type Ref, useCallback, useImperativeHandle, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { partitionByType } from './accept';
import type { RejectedFile } from './types';

export interface FilePickerHandle {
  /** Membuka dialog pemilih berkas OS; wajib dipanggil langsung dari gestur pengguna (handler klik). */
  open: () => void;
}

export interface FilePickerInputProps {
  /** Jenis (mime) yang diterima. */
  accept: readonly string[];
  anyType?: boolean;
  multiple?: boolean;
  directory?: boolean;
  onFiles(files: File[], rejected: RejectedFile[]): void;
  /** Dipakai tes untuk menemukan input tersembunyi. */
  testId?: string;
  ref?: Ref<FilePickerHandle>;
}

/**
 * Input berkas tersembunyi tanpa tombol: untuk pintasan (mis. item dropdown "Upload dari berkas") yang membuka pemilih
 * berkas OS dari gestur kliknya sendiri, sambil mempertahankan `file-picker.tsx` sebagai satu-satunya pembuat
 * `<input type="file">` di aplikasi.
 */
export function FilePickerInput({
  accept,
  anyType = false,
  multiple,
  directory = false,
  onFiles,
  testId = 'file-picker-input',
  ref,
}: FilePickerInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  useImperativeHandle(ref, () => ({ open: () => inputRef.current?.click() }), []);
  // `webkitdirectory` bukan atribut yang dikenal React, jadi dipasang lewat elemennya.
  const attach = useCallback(
    (input: HTMLInputElement | null) => {
      inputRef.current = input;
      if (directory) input?.setAttribute('webkitdirectory', '');
    },
    [directory],
  );
  return (
    <input
      ref={attach}
      type="file"
      hidden
      multiple={multiple}
      accept={anyType ? undefined : accept.join(',')}
      data-testid={testId}
      onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        // Pilihan yang sama dapat dipilih lagi.
        event.target.value = '';
        if (files.length === 0) return;
        if (anyType) {
          onFiles(files, []);
          return;
        }
        const split = partitionByType(files, accept);
        onFiles(split.files, split.rejected);
      }}
    />
  );
}

export interface FilePickerProps {
  /** Jenis (mime) yang diterima. Pemilih berkas dapat lolos dari filter `accept` (mis. "Semua berkas"), jadi dipisah lagi. */
  accept: readonly string[];
  /**
   * Menerima berkas jenis apa pun (mis. biner router `.npk`): `accept` diabaikan, tak ada atribut `accept` pada input
   * dan tak ada pemisahan menurut tipe. Ukuran/isi tetap diperiksa pemanggil.
   */
  anyType?: boolean;
  multiple?: boolean;
  /** Memilih satu folder beserta seluruh isinya; jalur relatif tiap berkas ada di `webkitRelativePath`. */
  directory?: boolean;
  /** Tombol ikon saja: `children` = ikon, teks ini menjadi nama aksesibel dan isi tooltip. */
  iconLabel?: string;
  disabled?: boolean;
  /** Berkas bertipe sah dan berkas yang ditolak (nama + alasan). Ukuran diperiksa pemanggil (`intakeFiles`). */
  onFiles(files: File[], rejected: RejectedFile[]): void;
  /** Label tombol. */
  children: ReactNode;
  className?: string;
}

/**
 * Tombol "Telusuri" berkas: satu-satunya tempat yang membuat `<input type="file">` (selain impor). Pilihan yang sama
 * dapat dipilih lagi; berkas dipisah menurut tipe seperti saat seret-lepas.
 */
export function FilePicker({
  accept,
  anyType = false,
  multiple,
  directory = false,
  iconLabel,
  disabled,
  onFiles,
  children,
  className,
}: FilePickerProps) {
  const pickerRef = useRef<FilePickerHandle | null>(null);
  const button = (
    <Button
      type="button"
      variant="outline"
      color="primary"
      disabled={disabled}
      className={className}
      {...(iconLabel === undefined ? {} : { size: 'icon' as const, 'aria-label': iconLabel })}
      onClick={() => pickerRef.current?.open()}
    >
      {children}
    </Button>
  );
  return (
    <>
      {iconLabel === undefined ? (
        button
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent>{iconLabel}</TooltipContent>
        </Tooltip>
      )}
      <FilePickerInput
        ref={pickerRef}
        accept={accept}
        anyType={anyType}
        multiple={multiple}
        directory={directory}
        onFiles={onFiles}
      />
    </>
  );
}
