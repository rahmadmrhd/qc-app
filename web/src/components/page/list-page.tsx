import { cn } from 'cn';
import { Ellipsis } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { ACTIONS, ActionButton, type ActionKind } from '@/components/action-button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useBackToClose } from '@/hooks/use-back-to-close';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { useIsMobile } from '@/hooks/use-mobile';
import { BulkActiveContext } from './bulk-active';
import { Fab, FabDock } from './fab';
import { HeadroomBar, HeadroomFrame } from './headroom-bar';
import { ListFrameContext } from './list-frame';
import { SelectModeProvider, useSelectMode } from './select-mode';
import { flattenActions } from './select-mode-bar';

/** Aksi utama halaman daftar (mis. Tambah): tombol paling kanan di header desktop, tombol mengambang di ponsel. */
export interface ListCreateAction {
  label: string;
  onClick: () => void;
  /** Jenis aksi untuk ikon, warna, dan gaya (bawaan `create`). */
  kind?: ActionKind;
  /** `data-tour` pada tombol (header di desktop, tombol mengambang di ponsel). */
  tour?: string;
}

/**
 * Kerangka halaman daftar (spek redesain 6.5): bar headroom (judul + aksi + filter), isi, dan bar aksi massal.
 * Desktop: bar aksi massal di dalam bar headroom, tepat di bawah filter dan di ATAS tabel (tinggi bar ikut
 * `--headroom-offset`, jadi header tabel yang menempel tetap benar; bar tak bersembunyi selama ada butir terpilih).
 * Ponsel: SATU bar `fixed` di bawah layar (mode pilih = satu bar, tanpa header pilihan di atas daftar).
 */
export function ListPage(props: ListPageProps) {
  return (
    <SelectModeProvider>
      <ListPageInner {...props} />
    </SelectModeProvider>
  );
}

interface ListPageProps {
  title: ReactNode;
  actions?: ReactNode;
  /** Aksi utama: header di desktop, tombol mengambang di ponsel (disembunyikan saat mode pilih). */
  createAction?: ListCreateAction;
  /** Hitungan hasil di samping judul, mis. "12 item" (diumumkan sopan ke pembaca layar). */
  count?: ReactNode;
  filters?: ReactNode;
  bulkBar?: ReactNode;
  children: ReactNode;
  /** `data-tour` pada bar judul. */
  tour?: string;
  /** `data-tour` pada pembungkus `actions`. */
  actionsTour?: string;
  /** Bar tak pernah bersembunyi (Kanban setinggi viewport). */
  pinned?: boolean;
}

function ListPageInner({
  title,
  actions,
  createAction,
  count,
  filters,
  bulkBar,
  children,
  tour,
  actionsTour,
  pinned,
}: ListPageProps) {
  const desktop = useIsDesktop();
  // SATU gerbang ponsel (viewport < 768, sama dengan judul navbar): judul tak tampil ganda pada 704-767 px.
  const phone = useIsMobile();
  const [bulkActive, setBulkActive] = useState(false);
  const selectMode = useSelectMode();
  const selectActive = bulkActive || selectMode !== null;
  const bulkNode = (
    <BulkActiveContext.Provider value={setBulkActive}>{bulkBar}</BulkActiveContext.Provider>
  );
  // Ponsel: semua aksi header pindah ke tombol mengambang.
  const floating = desktop ? [] : flattenActions(actions);
  const fab = !desktop && createAction ? createAction : null;
  const headerAction = desktop && createAction ? createAction : null;
  const hasActions = desktop && (Boolean(actions) || headerAction !== null);
  const hasDock = fab !== null || floating.length > 0;
  return (
    <HeadroomFrame
      pinned={pinned || (desktop && bulkActive)}
      className={hasDock ? 'gap-3 narrow:pb-24' : 'gap-3'}
    >
      <HeadroomBar tour={tour} className="space-y-3 pt-1 pb-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            {/* Ponsel: judul tampak = judul navbar; h1 tetap ada bagi pembaca layar. */}
            <h1 className={cn('text-xl font-semibold', phone && 'sr-only')}>{title}</h1>
            {count ? (
              <span role="status" className="text-sm text-muted-foreground">
                {count}
              </span>
            ) : null}
          </div>
          {hasActions ? (
            <div data-tour={actionsTour} className="flex flex-wrap items-center gap-2">
              {actions}
              {headerAction ? (
                <ActionButton
                  action={headerAction.kind ?? 'create'}
                  label={headerAction.label}
                  color="primary"
                  emphasis="primary"
                  onClick={headerAction.onClick}
                  data-tour={headerAction.tour}
                />
              ) : null}
            </div>
          ) : null}
        </div>
        {filters}
        {desktop ? bulkNode : null}
      </HeadroomBar>
      <div className="min-w-0">
        <ListFrameContext.Provider value>{children}</ListFrameContext.Provider>
      </div>
      {desktop ? null : bulkNode}
      {hasDock && !selectActive ? (
        <ActionDock items={floating} create={fab} tour={actionsTour} />
      ) : null}
    </HeadroomFrame>
  );
}

/**
 * Aksi halaman daftar (dan Dashboard) di ponsel: satu aksi = tombol mengambang yang langsung menjalankannya; lebih dari satu = laci
 * berisi aksi tambahan lalu aksi utama paling bawah. `actions` halaman sudah berupa tombol jadi, dipakai apa adanya.
 */
export function ActionDock({
  items,
  create = null,
  tour,
}: {
  items: ReactNode[];
  create?: ListCreateAction | null;
  tour?: string;
}) {
  const [open, setOpen] = useState(false);
  // Ponsel: tombol kembali menutup laci, bukan meninggalkan halaman.
  useBackToClose(open, () => setOpen(false));
  const createFab = create && items.length === 0;
  const Icon = ACTIONS[create?.kind ?? 'create'].icon;
  return (
    <FabDock {...(tour ? { tour } : {})}>
      {createFab ? (
        <Fab aria-label={create.label} data-tour={create.tour} onClick={create.onClick}>
          <Icon aria-hidden />
        </Fab>
      ) : !create && items.length === 1 ? (
        <div className="rounded-lg bg-background shadow-lg">{items}</div>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Fab color="primary" aria-label="Aksi lainnya" data-tour={create?.tour}>
              <Ellipsis aria-hidden />
            </Fab>
          </PopoverTrigger>
          {/* Klik butir menutup laci; dialog yang dibuka aksi dimiliki halaman, bukan butirnya. */}
          <PopoverContent
            side="top"
            align="end"
            className="flex w-auto min-w-56 flex-col items-stretch gap-2 p-2"
            onClick={() => setOpen(false)}
          >
            {items}
            {create ? (
              <ActionButton
                action={create.kind ?? 'create'}
                label={create.label}
                color="primary"
                emphasis="primary"
                onClick={create.onClick}
              />
            ) : null}
          </PopoverContent>
        </Popover>
      )}
    </FabDock>
  );
}
