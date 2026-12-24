import { ImageOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { type FileVariant, useFileUrl } from '@/modules/files/queries';

export interface ImageThumbProps {
  id: string;
  alt: string;
  className?: string;
  /** Varian kecil dari server (`files.get?size=`); tanpa ini = berkas asli (pratinjau besar). */
  size?: FileVariant;
}

/** Gambar dari berkas aplikasi (diambil lewat REST, privat) dengan status memuat dan gagal. */
export function ImageThumb({ id, alt, className, size }: ImageThumbProps) {
  const { url, isLoading, isError } = useFileUrl(id, size);
  if (isLoading) {
    return (
      <div
        role="img"
        aria-label="Memuat gambar"
        className={cn('animate-pulse rounded-md bg-muted', className)}
      />
    );
  }
  if (isError || !url) {
    return (
      <div
        role="img"
        aria-label="Gambar tidak tersedia"
        className={cn(
          'flex items-center justify-center rounded-md border bg-muted text-muted-foreground',
          className,
        )}
      >
        <ImageOff aria-hidden="true" className="size-5" />
      </div>
    );
  }
  return <img src={url} alt={alt} className={cn('rounded-md border object-cover', className)} />;
}
