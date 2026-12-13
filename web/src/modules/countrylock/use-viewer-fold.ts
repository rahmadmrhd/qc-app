// Penampil perangkat terbuka atau dilipat, diingat per komputer. Dipegang halaman (bukan panel) supaya tombol "Lihat"
// dapat membuka lipatan sebelum membuka perangkat.

import { useCallback, useState } from 'react';
import { loadWorkbenchPrefs, saveWorkbenchPrefs } from './lib/workbench-prefs';

export interface ViewerFold {
  open: boolean;
  setOpen(open: boolean): void;
}

export function useViewerFold(): ViewerFold {
  const [open, setOpenState] = useState<boolean>(() => loadWorkbenchPrefs().viewerOpen);
  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    saveWorkbenchPrefs({ viewerOpen: next });
  }, []);
  return { open, setOpen };
}
