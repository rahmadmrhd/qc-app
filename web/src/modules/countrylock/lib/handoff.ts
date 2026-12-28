import { api } from '@/lib/api';

/**
 * Serah-terima peramban -> aplikasi desktop (keputusan pemilik 2026-11-16): server menerbitkan tiket sekali pakai
 * (60 detik) untuk akun yang login di web, dibawa tautan `qc://` (`qc-beta://` dari staging) `country-lock?handoff=<tiket>&as=<email>`. `as` hanya
 * petunjuk tampilan untuk aplikasi desktop (yang menentukan akun adalah penukaran tiket di server).
 */
/** Web staging membuka aplikasi beta, selain itu aplikasi rilis (keputusan pemilik 2026-12-29). */
export function deepLinkScheme(hostname: string = window.location.hostname): 'qc' | 'qc-beta' {
  return hostname === 'qc-dev.rhd.my.id' ? 'qc-beta' : 'qc';
}

export function handoffUrl(ticket: string, email: string): string {
  return `${deepLinkScheme()}://country-lock?handoff=${encodeURIComponent(ticket)}&as=${encodeURIComponent(email)}`;
}

/**
 * Meminta tiket lalu membuka aplikasi desktop. Harus dipanggil dari gestur pengguna (klik): peramban menahan
 * peluncuran protokol eksternal tanpa aktivasi pengguna yang baru. Galat (tanpa izin, tanpa sesi, server mati)
 * dilempar ke pemanggil.
 */
export async function openInDesktop(): Promise<void> {
  const { ticket, email } = await api('desktop.handoff', {});
  window.location.href = handoffUrl(ticket, email);
}
