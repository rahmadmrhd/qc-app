import type { ReactNode } from 'react';
import type { ViewerImage, ViewerSource } from '@/components/image-viewer/image-viewer';
import { useFileUrl } from './queries';

function FileImage({ id, render }: { id: string; render: (image: ViewerImage) => ReactNode }) {
  return render(useFileUrl(id));
}

/** Sumber penampil gambar untuk berkas asli lewat `files.get` (sesi login). */
export function fileViewerSource(id: string): ViewerSource {
  return { load: (render) => <FileImage id={id} render={render} /> };
}
