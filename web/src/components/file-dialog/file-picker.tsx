import { type ReactNode, useCallback, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { partitionByType } from './accept';
import type { RejectedFile } from './types';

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
  const inputRef = useRef<HTMLInputElement | null>(null);
  // `webkitdirectory` bukan atribut yang dikenal React, jadi dipasang lewat elemennya.
  const attach = useCallback(
    (input: HTMLInputElement | null) => {
      inputRef.current = input;
      if (directory) input?.setAttribute('webkitdirectory', '');
    },
    [directory],
  );
  const button = (
    <Button
      type="button"
      variant="outline"
      color="primary"
      disabled={disabled}
      className={className}
      {...(iconLabel === undefined ? {} : { size: 'icon' as const, 'aria-label': iconLabel })}
      onClick={() => inputRef.current?.click()}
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
      <input
        ref={attach}
        type="file"
        hidden
        multiple={multiple}
        accept={anyType ? undefined : accept.join(',')}
        data-testid="file-picker-input"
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
    </>
  );
}
