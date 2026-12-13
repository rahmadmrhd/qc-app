// Tinggi ruang kerja Country Lock (Task 9): tinggi viewport dikurangi navbar aplikasi (h-14 = 3.5rem; halaman ini di
// luar `_app` sehingga TANPA `HeadroomBar`/`--headroom-offset`, hanya navbar polos) dan tinggi semua spanduk aplikasi
// `[data-app-banner]` yang sedang tampil (update UI, server offline, dst.) — rumus yang sama dipakai `useViewportFit`
// untuk kanban/tabel, memakai ulang pengukur yang sama (`useAppBannerHeight`) alih-alih mengukur sendiri.

import { useAppBannerHeight } from '@/lib/viewport-fit';

export function useWorkbenchHeight(): string {
  const bannerHeight = useAppBannerHeight(true);
  return `calc(100dvh - 3.5rem - ${bannerHeight}px)`;
}
