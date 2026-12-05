import { type DragEvent, type ReactNode, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { partitionByType } from './accept';
import { type DroppedFiles, readDropped } from './read-dropped';

export type FileDropZoneProps = {
  children: ReactNode;
  className?: string;
  disabled?: boolean;
} & (
  | {
      accept: readonly string[];
      /** Berkas bertipe sah, dan berkas yang ditolak (nama + alasan). Ukuran diperiksa oleh `intakeFiles`/`checkFile`. */
      onFiles(files: File[], rejected: { name: string; reason: string }[]): void;
      onEntries?: never;
      labelFor?: never;
    }
  | {
      /**
       * Menerima berkas jenis apa pun beserta FOLDER yang dijatuhkan (dibaca rekursif, susunannya dipertahankan);
       * `target` = elemen tempat dijatuhkan. Pemeriksaan jenis dan ukuran dilakukan pemanggil.
       */
      onEntries(dropped: DroppedFiles, target: Element): void;
      /** Teks penanda saat berkas diseret di atas `target`. */
      labelFor?(target: Element): string;
      accept?: never;
      onFiles?: never;
    }
);

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

/** Area seret-lepas berkas: memisahkan berkas sah/tak sah berdasarkan tipe, lalu menyerahkannya ke `onFiles`. */
export function FileDropZone(props: FileDropZoneProps) {
  const { children, className, disabled } = props;
  const [active, setActive] = useState(false);
  const [label, setLabel] = useState<string | null>(null);
  // Hitung masuk/keluar anak elemen agar penanda tidak berkedip.
  const depth = useRef(0);

  function reset() {
    depth.current = 0;
    setActive(false);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    if (disabled || !hasFiles(event)) return;
    event.preventDefault();
    // Sudah ditangani di sini: event React menggelembung lewat portal ke zona leluhur (mis. dialog di dalam field).
    event.stopPropagation();
    reset();
    if (props.onEntries !== undefined) {
      const deliver = props.onEntries;
      const target = event.target as Element;
      void readDropped(event.dataTransfer).then((dropped) => {
        if (dropped.files.length > 0 || dropped.failed) deliver(dropped, target);
      });
      return;
    }
    const split = partitionByType(Array.from(event.dataTransfer.files), props.accept);
    if (split.files.length > 0 || split.rejected.length > 0) {
      props.onFiles(split.files, split.rejected);
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: area seret-lepas; unggah lewat papan ketik tersedia lewat tombol Telusuri
    <div
      data-file-drop-zone=""
      data-active={active ? '' : undefined}
      className={cn('relative', className)}
      onDragEnter={(event) => {
        if (disabled || !hasFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        depth.current += 1;
        setActive(true);
      }}
      onDragOver={(event) => {
        if (disabled || !hasFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'copy';
        if (props.labelFor) setLabel(props.labelFor(event.target as Element));
        setActive(true);
      }}
      onDragLeave={(event) => {
        if (disabled || !hasFiles(event)) return;
        event.stopPropagation();
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setActive(false);
      }}
      onDrop={onDrop}
    >
      {children}
      {active ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary/10 text-sm font-medium text-primary">
          {/* Zona bisa lebih tinggi daripada layar: penandanya menempel di area yang terlihat. */}
          <span className="sticky top-[40vh] bottom-[40vh] rounded bg-background/90 px-3 py-1 text-center">
            {label ?? 'Lepaskan berkas di sini'}
          </span>
        </div>
      ) : null}
    </div>
  );
}
