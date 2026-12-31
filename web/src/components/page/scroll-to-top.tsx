import { ArrowUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

/** Jarak gulir (px) sebelum tombol "ke atas" muncul. */
export const SCROLL_TOP_THRESHOLD = 800;

/** Penggulir dalam halaman yang dihitung (selain jendela): tabel, kolom kanban, dan yang menandai diri. */
const SCROLLERS = '[data-slot="table-scroller"],[data-slot="column-cards"],[data-scroll-top]';
/** Penggulir di dalam dialog tak dihitung. */
const DIALOGS = '[role="dialog"],[role="alertdialog"]';

const offsetOf = (target: Window | Element) =>
  target instanceof Element ? target.scrollTop : target.scrollY;

/**
 * Tombol "ke atas" global (dipasang sekali di rute akar): muncul setelah halaman atau penggulir di dalamnya digulir
 * jauh. Letaknya di atas bar aksi bawah, tombol aksi mengambang, dan bilah status. `prefers-reduced-motion` = lompat.
 */
export function ScrollToTop() {
  const [target, setTarget] = useState<Window | Element | null>(null);
  useEffect(() => {
    const track = (next: Window | Element) =>
      setTarget((current) =>
        offsetOf(next) > SCROLL_TOP_THRESHOLD ? next : current === next ? null : current,
      );
    // Peristiwa `scroll` elemen tak menggelembung: ditangkap di `document`.
    const onScroll = (event: Event) => {
      const source = event.target;
      if (source instanceof Element && source !== document.documentElement) {
        if (source.matches(SCROLLERS) && !source.closest(DIALOGS)) track(source);
      } else track(window);
    };
    track(window);
    const options = { capture: true, passive: true };
    document.addEventListener('scroll', onScroll, options);
    window.addEventListener('scroll', onScroll, options);
    return () => {
      document.removeEventListener('scroll', onScroll, options);
      window.removeEventListener('scroll', onScroll, options);
    };
  }, []);
  if (!target || (target instanceof Element && !target.isConnected)) return null;
  return (
    <Button
      type="button"
      size="icon"
      variant="outline"
      color="secondary"
      aria-label="Ke atas"
      data-slot="scroll-to-top"
      onClick={() => {
        const reduce =
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        target.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
      }}
      className="fixed right-4 bottom-[calc(1rem+max(env(safe-area-inset-bottom),var(--action-bar-h,0px)+var(--kb,0px)+var(--status-bar-h,0px)))] z-30 size-12 touch:size-12 rounded-full bg-background shadow-md [html:has([data-slot=fab-dock])_&]:right-5 [html:has([data-slot=fab-dock])_&]:bottom-[calc(5.5rem+max(env(safe-area-inset-bottom),var(--action-bar-h,0px)+var(--kb,0px)+var(--status-bar-h,0px)))] [html:has([data-slot=workbench-status-bar])_&]:bottom-12"
    >
      <ArrowUp aria-hidden />
    </Button>
  );
}
