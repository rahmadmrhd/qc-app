import { cn } from '@/lib/utils';
import { useFileUrl } from '@/modules/files/queries';

/** Gambar logo BU di latar putih (logo dirancang untuk kertas, juga di mode gelap). */
export function BuLogo({
  id,
  alt,
  size = 160,
  className,
}: {
  id: string;
  alt: string;
  size?: 160 | 640;
  className?: string;
}) {
  const { url, isError } = useFileUrl(id, size);
  if (isError)
    return <span className="text-xs text-destructive-text">Logo tidak dapat dimuat</span>;
  const box = cn('size-12 shrink-0 rounded-md border bg-white object-contain p-1', className);
  if (!url) return <span aria-hidden="true" className={box} />;
  return <img src={url} alt={alt} className={box} />;
}
