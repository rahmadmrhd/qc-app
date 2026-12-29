import type { ReactNode } from 'react';
import type { ViewerImage, ViewerSource } from '@/components/image-viewer/image-viewer';
import { usePostelFileUrl } from '../queries';

/** Gambar kecil lampiran, dimuat lewat `postelFiles.get` (privat) sebagai URL objek. */
export function PostelImage({ id, alt }: { id: string; alt: string }) {
  const { url, isLoading, isError } = usePostelFileUrl(id);
  if (isLoading) {
    return (
      <div role="img" aria-label="Memuat gambar" className="size-full animate-pulse bg-muted" />
    );
  }
  if (isError || !url) {
    return (
      <div
        role="img"
        aria-label="Gambar tidak tersedia"
        className="flex size-full items-center justify-center bg-muted text-xs text-muted-foreground"
      >
        Tidak tersedia
      </div>
    );
  }
  return <img src={url} alt={alt} className="size-full object-cover" />;
}

function PostelViewerImage({
  id,
  render,
}: {
  id: string;
  render: (image: ViewerImage) => ReactNode;
}) {
  return render(usePostelFileUrl(id));
}

export function postelViewerSource(id: string): ViewerSource {
  return { load: (render) => <PostelViewerImage id={id} render={render} /> };
}
