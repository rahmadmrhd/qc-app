"use client"

import * as React from "react"
import { cn } from "cn"
import { Dialog as SheetPrimitive } from "radix-ui"

import { Button } from "@/components/ui/button"
import { SheetHandle } from "@/components/sheet-handle"
import { useBackToCloseRoot } from "@/hooks/use-back-to-close"
import { shouldFocusContainerOnOpen } from "@/lib/open-focus"
import { XIcon } from "lucide-react"

/** Meminta lembar yang sedang terbuka menutup (dipakai gestur seret ke bawah pada lembar bawah). */
const SheetCloseContext = React.createContext<(() => void) | null>(null)

function Sheet({
  open,
  defaultOpen,
  onOpenChange,
  backToClose,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Root> & { backToClose?: boolean }) {
  // Ponsel: back menutup panel (hook no-op di desktop).
  const root = useBackToCloseRoot({ open, defaultOpen, onOpenChange, backToClose })
  const changeOpen = root.onOpenChange
  const requestClose = React.useCallback(() => changeOpen(false), [changeOpen])
  return (
    <SheetCloseContext.Provider value={requestClose}>
      <SheetPrimitive.Root data-slot="sheet" {...root} {...props} />
    </SheetCloseContext.Provider>
  )
}

function SheetTrigger({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetPortal({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

/**
 * Pegangan lembar bawah: gestur dan keyboard ada di `SheetHandle` bersama (`@/components/sheet-handle`); di sini hanya
 * menyambungkan "tutup" ke akar `Sheet`.
 */
function SheetBottomHandle({
  expanded,
  onExpandedChange,
  contentRef,
}: {
  expanded: boolean
  onExpandedChange: (next: boolean) => void
  contentRef: React.RefObject<HTMLDivElement | null>
}) {
  const requestClose = React.useContext(SheetCloseContext)
  return (
    <SheetHandle
      expanded={expanded}
      onExpandedChange={onExpandedChange}
      onClose={requestClose}
      targetRef={contentRef}
    />
  )
}

function SheetContent(props: SheetContentProps) {
  // Isi dibungkus komponen anak di bawah `SheetPortal`: portal Radix hanya memasang anaknya saat terbuka, jadi keadaan
  // `expanded` di anak itu otomatis kembali collapsed tiap lembar dibuka lagi (state di `SheetContent` sendiri hidup
  // selama pemanggilnya, bukan selama lembar terbuka).
  return (
    <SheetPortal>
      <SheetContentBody {...props} />
    </SheetPortal>
  )
}

type SheetContentProps = React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left"
  showCloseButton?: boolean
}

function SheetContentBody({
  className,
  children,
  side = "right",
  showCloseButton = true,
  style,
  onOpenAutoFocus,
  ref: outerRef,
  ...props
}: SheetContentProps) {
  const bottom = side === "bottom"
  // Tiga keadaan lembar bawah: collapsed (tinggi isi), expanded (layar penuh), tertutup (tak dirender). Komponen ini
  // hanya terpasang selama lembar terbuka (lihat `SheetContent`), jadi keadaan kembali collapsed pada pembukaan berikutnya.
  const [expanded, setExpanded] = React.useState(false)
  const contentRef = React.useRef<HTMLDivElement>(null)
  // `SheetContentBody` adalah anak langsung `SheetPortal` (Slot Radix menitipkan `ref` ke sini): gabungkan dengan
  // `contentRef` milik pegangan, jangan menimpanya.
  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      contentRef.current = node
      if (typeof outerRef === "function") outerRef(node)
      else if (outerRef) outerRef.current = node
    },
    [outerRef]
  )
  return (
    <>
      <SheetOverlay />
      <SheetPrimitive.Content
        ref={setRef}
        data-slot="sheet-content"
        data-side={side}
        data-expanded={bottom && expanded ? "true" : undefined}
        onOpenAutoFocus={(event) => {
          onOpenAutoFocus?.(event)
          if (event.defaultPrevented) return
          if (!shouldFocusContainerOnOpen()) return
          event.preventDefault()
          contentRef.current?.focus({ preventScroll: true })
        }}
        className={cn(
          "fixed z-50 flex flex-col gap-4 bg-popover bg-clip-padding text-sm text-popover-foreground [--tabs-surface:var(--popover)] shadow-lg transition duration-200 ease-in-out motion-reduce:animate-none motion-reduce:transition-none data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-[side=bottom]:data-open:slide-in-from-bottom-10 data-[side=left]:data-open:slide-in-from-left-10 data-[side=right]:data-open:slide-in-from-right-10 data-[side=top]:data-open:slide-in-from-top-10 data-closed:animate-out data-closed:fade-out-0 data-[side=bottom]:data-closed:slide-out-to-bottom-10 data-[side=left]:data-closed:slide-out-to-left-10 data-[side=right]:data-closed:slide-out-to-right-10 data-[side=top]:data-closed:slide-out-to-top-10 data-[expanded=true]:rounded-none data-[expanded=true]:pt-[env(safe-area-inset-top)]",
          className
        )}
        style={bottom && expanded ? { ...style, height: "100dvh", maxHeight: "none" } : style}
        {...props}
      >
        {bottom ? (
          <SheetBottomHandle
            expanded={expanded}
            onExpandedChange={setExpanded}
            contentRef={contentRef}
          />
        ) : null}
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close data-slot="sheet-close" asChild>
            <Button
              variant="ghost"
              className="absolute top-3 right-3"
              size="icon-sm"
            >
              <XIcon
              />
              <span className="sr-only">Close</span>
            </Button>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-0.5 p-4", className)}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  )
}

function SheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn(
        "font-heading text-base font-medium text-foreground",
        className
      )}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
