import type { QrLayout, QrStyle } from '@shared/qrcode';
import { LABEL_MM, layoutLabel, SHEET, sheetCells } from '@shared/qrcode';
import { useEffect, useState } from 'react';
import { ImageViewer } from '@/components/image-viewer/image-viewer';
import { registerCanvasFonts } from '../lib/fonts';
import { createCanvasMeasure } from '../lib/measure';
import { qrMatrix } from '../lib/qr-matrix';
import { renderLabelCanvas } from '../lib/render-canvas';

const SHEET_PX_PER_MM = 4;
export interface SheetPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  design: {
    title: string;
    subtitle: string;
    footer: string;
    link: string;
    layout: QrLayout;
    style?: QrStyle;
  };
  logoUrl: string | null;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Logo tidak dapat dimuat'));
    image.src = url;
  });
}

/** Pratinjau seluruh lembar 10 × 14 (hanya saat dibuka); tidak ada efek samping. */
export function SheetPreviewDialog({
  open,
  onOpenChange,
  design,
  logoUrl,
}: SheetPreviewDialogProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setState('loading');
    setUrl(null);
    (async () => {
      await registerCanvasFonts().catch(() => undefined);
      const matrix = qrMatrix(design.link.trim() || 'https://contoh.com');
      const logo = logoUrl ? await loadImage(logoUrl) : null;
      const layout = layoutLabel(
        {
          ...design,
          hasLogo: logo !== null,
          logoAspect: logo ? logo.naturalWidth / logo.naturalHeight : 1,
          qrModules: matrix.length,
        },
        createCanvasMeasure(),
      );
      const label = renderLabelCanvas(
        layout,
        matrix,
        logo ? { image: logo, width: logo.naturalWidth, height: logo.naturalHeight } : null,
        SHEET_PX_PER_MM * 4,
      );
      const canvas = document.createElement('canvas');
      canvas.width = SHEET.widthMm * SHEET_PX_PER_MM;
      canvas.height = SHEET.heightMm * SHEET_PX_PER_MM;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Peramban tidak mendukung pengolahan gambar');
      if (!alive) return;
      const side = LABEL_MM * SHEET_PX_PER_MM;
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      for (const cell of sheetCells()) {
        context.drawImage(
          label,
          cell.xMm * SHEET_PX_PER_MM,
          cell.yMm * SHEET_PX_PER_MM,
          side,
          side,
        );
      }
      context.strokeStyle = '#737373';
      context.lineWidth = 1;
      for (let c = 0; c <= SHEET.columns; c++) {
        context.strokeRect(c * side, 0, 0, canvas.height);
      }
      for (let r = 0; r <= SHEET.rows; r++) {
        context.strokeRect(0, r * side, canvas.width, 0);
      }
      setUrl(canvas.toDataURL('image/png'));
      setState('ready');
    })().catch(() => {
      if (alive) setState('error');
    });
    return () => {
      alive = false;
    };
  }, [open, design, logoUrl]);

  return (
    <ImageViewer
      items={[
        {
          key: 'sheet',
          title: 'Pratinjau lembar 10 × 14',
          alt: 'Gambar lembar 10 × 14',
          load: (render) => render({ url, isLoading: state !== 'error' }),
          filename: 'pratinjau-lembar.png',
          fit: 'width',
          width: SHEET.widthMm * SHEET_PX_PER_MM,
          height: SHEET.heightMm * SHEET_PX_PER_MM,
          extra: (
            <>
              <p className="text-sm text-muted-foreground">
                Lembar 300 × 420 mm dengan sel 30 mm tanpa margin dan garis potong. Ini hanya
                pratinjau; belum ada yang disimpan.
              </p>
              {state === 'error' ? (
                <p role="alert" className="text-sm text-destructive-text">
                  Pratinjau gagal dibuat.
                </p>
              ) : null}
            </>
          ),
        },
      ]}
      activeKey={open ? 'sheet' : null}
      onActiveKeyChange={(key) => {
        if (key === null) onOpenChange(false);
      }}
      viewportTestId="sheet-viewport"
    />
  );
}
