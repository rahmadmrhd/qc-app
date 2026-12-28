import { FileSpreadsheet, Upload } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { FileDropZone, FilePicker } from '@/components/file-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface SourcePickerProps {
  /** Berkas yang sudah dibaca: nama dan keterangannya; `null` = belum ada. */
  loaded: { name: string; detail: ReactNode } | null;
  reading?: boolean;
  /** Tidak diisi = sumber tak dapat diganti di sini. */
  onFiles?: ((files: readonly File[]) => void) | undefined;
  /** Diisi = tampilkan isian tautan Google Spreadsheet. */
  onLink?: ((url: string) => void) | undefined;
  emptyTitle?: string;
  emptyHint?: string;
}

/** Pemilih sumber impor: berkas (seret atau pilih) dan, opsional, tautan Google Spreadsheet. */
export function SourcePicker({
  loaded,
  reading = false,
  onFiles,
  onLink,
  emptyTitle = 'Pilih atau jatuhkan file',
  emptyHint = 'Mendukung .xls, .xlsx, dan .csv. File dibaca langsung di browser Anda.',
}: SourcePickerProps) {
  const id = useId();
  const [link, setLink] = useState('');

  const icon = (
    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-success-text/15 text-success-text">
      <FileSpreadsheet className="size-4" aria-hidden />
    </div>
  );
  const info = loaded ? (
    <div className="min-w-0 flex-1">
      <p className="truncate font-medium">{loaded.name}</p>
      <p className="text-xs text-muted-foreground">{loaded.detail}</p>
    </div>
  ) : null;

  if (!onFiles) {
    return loaded ? (
      <div className="flex items-center gap-3 rounded-lg border border-dashed border-input bg-card p-3">
        {icon}
        {info}
      </div>
    ) : null;
  }

  const submit = () => {
    if (link.trim() !== '' && !reading) onLink?.(link.trim());
  };

  return (
    <div className="space-y-2">
      <FileDropZone
        disabled={reading}
        onEntries={(dropped) => onFiles(dropped.files.map((item) => item.file))}
        labelFor={() => 'Lepaskan file Excel atau CSV di sini'}
      >
        {loaded ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-input bg-card p-3">
            {icon}
            {info}
            <FilePicker accept={[]} anyType disabled={reading} onFiles={onFiles}>
              Ganti file
            </FilePicker>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-input bg-card px-4 py-10 text-center">
            <div className="flex size-11 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Upload className="size-5" aria-hidden />
            </div>
            <div className="space-y-1">
              <p className="font-medium">{reading ? 'Membaca file…' : emptyTitle}</p>
              <p className="text-xs text-muted-foreground">{emptyHint}</p>
            </div>
            <FilePicker accept={[]} anyType disabled={reading} onFiles={onFiles}>
              {reading ? 'Membaca…' : 'Pilih file'}
            </FilePicker>
          </div>
        )}
      </FileDropZone>
      {onLink ? (
        <div className="space-y-1">
          <Label htmlFor={`${id}-link`}>Atau tautan Google Spreadsheet</Label>
          {/* Bukan <form>: pemilih ini dipakai di dalam form langkah impor. */}
          <div className="flex flex-wrap gap-2">
            <Input
              id={`${id}-link`}
              type="url"
              inputMode="url"
              className="min-w-48 flex-1"
              placeholder="https://docs.google.com/spreadsheets/d/..."
              value={link}
              onChange={(event) => setLink(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                submit();
              }}
            />
            <Button
              type="button"
              variant="outline"
              color="primary"
              disabled={reading || link.trim() === ''}
              onClick={submit}
            >
              Ambil
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Spreadsheet harus dibagikan ke "siapa saja yang punya link".
          </p>
        </div>
      ) : null}
    </div>
  );
}
