import { useBlocker } from '@tanstack/react-router';
import { leaveBlocker } from '@/lib/leave-blocker';
import { isAuthenticated } from '@/modules/auth/session';
import { draftWritesSuspended } from '@/modules/serial/lib/draft-store';

const MESSAGE =
  'Masih ada foto bukti yang diunggah atau gagal. Pindah halaman akan membuangnya. Tetap pindah?';

/** Dipasang hanya selama ada unggahan berjalan atau gagal: antreannya milik halaman Country Lock. */
export function UploadLeaveGuard() {
  useBlocker({
    // Keluar akun dan sesi berakhir membatalkan antrean tanpa ditanya.
    shouldBlockFn: leaveBlocker(
      () => isAuthenticated() && !draftWritesSuspended() && !window.confirm(MESSAGE),
    ),
    // Menutup jendela sudah dijaga proses utama; `beforeunload` di sini akan menahan muat ulang "Hentikan".
    enableBeforeUnload: false,
  });
  return null;
}
