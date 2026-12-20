import * as React from "react"
import { cn } from "cn"
import { Dialog as DialogPrimitive } from "radix-ui"

import { Button } from "@/components/ui/button"
import { useBackToCloseRoot } from "@/hooks/use-back-to-close"
import { shouldFocusContainerOnOpen } from "@/lib/open-focus"
import { XIcon } from "lucide-react"

function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  backToClose,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root> & { backToClose?: boolean }) {
  // Ponsel: back menutup dialog (hook no-op di desktop).
  const root = useBackToCloseRoot({ open, defaultOpen, onOpenChange, backToClose })
  return <DialogPrimitive.Root data-slot="dialog" {...root} {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

/**
 * `size="full-on-phone"`: di < 768 px dialog menjadi layar penuh (tinggi `var(--vvh, 100dvh)` dan `top: var(--vv-top, 0)`
 * agar footer menempel di atas papan ketik layar, tanpa sudut membulat, area aman notch/bilah gestur dihormati); >= 768 px
 * ukuran dialog biasa tidak berubah. Selektor memakai atribut `data-size` agar lebih spesifik daripada kelas ukuran
 * pemakai (mis. `max-h-[95vh]`, `h-[calc(100dvh-2rem)]`, `sm:max-w-5xl`) di antara 640 dan 767 px juga. Dipakai dialog
 * yang tingginya lebih dari separuh layar ponsel (spek revisi tampilan lanjutan P6).
 */
const FULL_ON_PHONE =
  'max-md:data-[size=full-on-phone]:top-[var(--vv-top,0px)] max-md:data-[size=full-on-phone]:left-0 max-md:data-[size=full-on-phone]:h-[var(--vvh,100dvh)] max-md:data-[size=full-on-phone]:max-h-none max-md:data-[size=full-on-phone]:w-screen max-md:data-[size=full-on-phone]:max-w-none max-md:data-[size=full-on-phone]:translate-x-0 max-md:data-[size=full-on-phone]:translate-y-0 max-md:data-[size=full-on-phone]:rounded-none max-md:data-[size=full-on-phone]:ring-0 max-md:data-[size=full-on-phone]:pt-[env(safe-area-inset-top)] max-md:data-[size=full-on-phone]:pb-[env(safe-area-inset-bottom)] max-md:data-[size=full-on-phone]:[--kb:0px]'

/** `size="full"`: layar penuh di semua lebar (pemindai kamera); badan tanpa padding dan jarak, pemakai menata sendiri. */
const FULL =
  'data-[size=full]:inset-0 data-[size=full]:top-0 data-[size=full]:left-0 data-[size=full]:h-dvh data-[size=full]:max-h-none data-[size=full]:w-screen data-[size=full]:max-w-none data-[size=full]:translate-x-0 data-[size=full]:translate-y-0 data-[size=full]:rounded-none data-[size=full]:ring-0 data-[size=full]:pt-[env(safe-area-inset-top)] data-[size=full]:pb-[env(safe-area-inset-bottom)]'

/**
 * Ruang gulir daftar saran combobox ponsel (`--list-room`, `lib/list-room.ts`). Sebagai padding penggulir ruang itu
 * berada DI LUAR kotak isi, jadi footer/bar sticky (kotak penampungnya = kotak isi) ikut terangkat setinggi ruang itu
 * dengan celah kosong di bawahnya. Maka ruangnya dipasang di dalam alur isi, tepat SEBELUM footer/bar sticky
 * (`DialogListRoom`, dan margin atas pada bar inline): footer tetap menempel di dasar penggulir sementara field
 * dapat digulir ke atas. Hanya dialog TANPA footer/bar sticky memakai padding bawah sebagai cadangan.
 */
export const DIALOG_SCROLL_ROOM =
  'pb-[calc(1rem+var(--list-room,0px))] has-[[data-slot=dialog-footer],[data-slot=alert-dialog-footer],[data-slot=sticky-action-bar].sticky]:pb-4 [&_[data-slot=sticky-action-bar].sticky]:mt-[var(--list-room,0px)]'

/** Elemen pengikut setinggi `--list-room` yang ditaruh tepat sebelum footer; nol tinggi dan tanpa jarak saat daftar tertutup. */
function DialogListRoom({ slot = "dialog-list-room" }: { slot?: string }) {
  return (
    <div
      aria-hidden
      data-slot={slot}
      className="pointer-events-none h-[var(--list-room,0px)] shrink-0 [[data-slot$=scroll]>&]:-mb-[var(--dialog-gap,1rem)]"
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  size = "default",
  onOpenAutoFocus,
  ref: outerRef,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  size?: "default" | "full-on-phone" | "full"
}) {
  const contentRef = React.useRef<HTMLDivElement>(null)
  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      contentRef.current = node
      if (typeof outerRef === "function") outerRef(node)
      else if (outerRef) outerRef.current = node
    },
    [outerRef]
  )
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={setRef}
        data-slot="dialog-content"
        data-size={size}
        onOpenAutoFocus={(event) => {
          onOpenAutoFocus?.(event)
          if (event.defaultPrevented) return
          if (!shouldFocusContainerOnOpen()) return
          event.preventDefault()
          contentRef.current?.focus({ preventScroll: true })
        }}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl bg-popover text-sm text-popover-foreground [--tabs-surface:var(--popover)] ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          size === "full-on-phone" && FULL_ON_PHONE,
          size === "full" && FULL,
          className
        )}
        {...props}
      >
        {/* Cangkang tidak pernah di-scroll: hanya badan ini yang di-scroll; DialogHeader dan DialogFooter menempel
            (sticky) di tepi atas/bawahnya, sehingga tetap terlihat tanpa pembungkus tambahan di pemakai. */}
        <div
          data-slot="dialog-scroll"
          className={cn(
            "flex min-h-0 flex-1 scroll-py-20 flex-col overflow-x-hidden overflow-y-auto",
            size === "full"
              ? "gap-0 p-0 [--dialog-gap:0px]"
              : cn("gap-4 p-4 [--dialog-gap:1rem]", DIALOG_SCROLL_ROOM)
          )}
        >
          {children}
        </div>
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button
              variant="ghost"
              className={cn(
                "absolute top-2 right-2 z-20",
                size === "full-on-phone" &&
                  "max-md:top-[calc(0.5rem+env(safe-area-inset-top))]"
              )}
              size="icon-sm"
            >
              <XIcon
              />
              <span className="sr-only">Close</span>
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn(
        "sticky -top-4 z-10 -mx-4 -mt-4 -mb-2 flex flex-col gap-2 bg-popover px-4 pt-4 pb-2",
        className
      )}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <>
      <DialogListRoom />
      <div
        data-slot="dialog-footer"
        className={cn(
          "sticky -bottom-4 z-10 -mx-4 -mb-4 mt-auto flex flex-col-reverse gap-2 rounded-b-xl border-t bg-popover bg-linear-to-b from-muted/50 to-muted/50 p-4 sm:flex-row sm:justify-end",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close asChild>
            <Button variant="outline">Close</Button>
          </DialogPrimitive.Close>
        )}
      </div>
    </>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-base leading-none font-medium wrap-anywhere",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground wrap-anywhere *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogListRoom,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
