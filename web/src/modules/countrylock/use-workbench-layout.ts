// Susunan ruang kerja Country Lock per akun: dimuat dari localStorage (kunci per email) dan ditulis tiap mutasi.
// Dipegang halaman supaya menu Layout, palet perintah, pintasan, dan kerangka daerah membaca satu sumber.

import { useCallback, useRef, useState } from 'react';
import {
  type BottomTab,
  DEFAULT_LAYOUT,
  type LayoutPrefs,
  loadLayout,
  type NamedPreset,
  saveLayout,
  withPreset,
  withSizes,
} from './lib/layout-prefs';

export interface WorkbenchLayout {
  prefs: LayoutPrefs;
  applyPreset(name: NamedPreset): void;
  setFlag(key: 'showPanel' | 'showBottom' | 'showStatus' | 'showWeb', value: boolean): void;
  setSizes(patch: Partial<LayoutPrefs['sizes']>): void;
  setBottomTab(tab: BottomTab): void;
  reset(): void;
}

interface Held {
  email: string | null;
  prefs: LayoutPrefs;
}

export function useWorkbenchLayout(email: string | null): WorkbenchLayout {
  const [held, setHeld] = useState<Held>(() => ({ email, prefs: loadLayout(email) }));
  // Akun berganti: muat susunan akun itu saat render yang sama, supaya susunan akun lama tak sempat tampil/tertulis.
  let current = held;
  if (held.email !== email) {
    current = { email, prefs: loadLayout(email) };
    setHeld(current);
  }
  const latest = useRef(current);
  latest.current = current;

  const commit = useCallback((next: LayoutPrefs) => {
    const owner = latest.current.email;
    latest.current = { email: owner, prefs: next };
    saveLayout(owner, next);
    setHeld(latest.current);
  }, []);

  const applyPreset = useCallback(
    (name: NamedPreset) => commit(withPreset(latest.current.prefs, name)),
    [commit],
  );
  const setFlag = useCallback(
    (key: 'showPanel' | 'showBottom' | 'showStatus' | 'showWeb', value: boolean) => {
      const prefs = latest.current.prefs;
      if (prefs[key] === value) return;
      commit({ ...prefs, [key]: value, preset: 'Kustom' });
    },
    [commit],
  );
  const setSizes = useCallback(
    (patch: Partial<LayoutPrefs['sizes']>) => {
      const next = withSizes(latest.current.prefs, patch);
      if (next) commit(next);
    },
    [commit],
  );
  const setBottomTab = useCallback(
    (tab: BottomTab) => {
      const prefs = latest.current.prefs;
      if (prefs.bottomTab === tab) return;
      commit({ ...prefs, bottomTab: tab });
    },
    [commit],
  );
  const reset = useCallback(
    () => commit({ ...DEFAULT_LAYOUT, sizes: { ...DEFAULT_LAYOUT.sizes } }),
    [commit],
  );

  return { prefs: current.prefs, applyPreset, setFlag, setSizes, setBottomTab, reset };
}
