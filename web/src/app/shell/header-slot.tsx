import { cn } from 'cn';
import { createContext, type ReactNode, useCallback, useContext, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Slot header: halaman anak menitipkan kontrolnya ke header cangkang (navbar tunggal) lewat portal, tanpa mengangkat
 * state halaman ke `AppShell`. `HeaderSlotTarget` dirender cangkang (atau header ringan rute tanpa cangkang),
 * `HeaderSlot` dirender halaman.
 */
interface HeaderSlotContextValue {
  target: HTMLElement | null;
  setTarget: (node: HTMLElement | null) => void;
}

const HeaderSlotContext = createContext<HeaderSlotContextValue | null>(null);

export function HeaderSlotProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  return (
    <HeaderSlotContext.Provider value={{ target, setTarget }}>
      {children}
    </HeaderSlotContext.Provider>
  );
}

/** Pembungkus untuk cangkang: memasang Provider hanya bila belum ada di atasnya (rute tanpa cangkang memasangnya sendiri). */
export function HeaderSlotProviderIfMissing({ children }: { children: ReactNode }) {
  const existing = useContext(HeaderSlotContext);
  if (existing) return <>{children}</>;
  return <HeaderSlotProvider>{children}</HeaderSlotProvider>;
}

/** Titik sisip di header. `contents`: isi slot menjadi anak langsung baris flex header. */
export function HeaderSlotTarget({ className }: { className?: string }) {
  const ctx = useContext(HeaderSlotContext);
  const setTarget = ctx?.setTarget;
  // Ref stabil: ref inline berganti tiap render sehingga memanggil setTarget(null) lalu setTarget(node) terus-menerus.
  const ref = useCallback(
    (node: HTMLDivElement | null) => {
      setTarget?.(node);
    },
    [setTarget],
  );
  return <div data-slot="header-slot" className={cn('contents', className)} ref={ref} />;
}

/** Isi slot. Tidak merender apa pun bila belum ada target (mis. sebelum header terpasang). */
export function HeaderSlot({ children }: { children: ReactNode }) {
  const target = useContext(HeaderSlotContext)?.target ?? null;
  if (!target) return null;
  return createPortal(children, target);
}
