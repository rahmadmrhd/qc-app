import type { AccessRequestResult } from '@countrylock/bridge-contract';
import { CSRF_HEADERS } from '@/lib/api/client';

/** Web: email yang baru ditolak (dari cookie bukti milik server); `null` bila tak ada atau kedaluwarsa. */
export async function loadAccessRequestEmail(): Promise<string | null> {
  try {
    const response = await fetch('/auth/access-request', { cache: 'no-store' });
    if (!response.ok) return null;
    const { email } = (await response.json()) as { email?: unknown };
    return typeof email === 'string' ? email : null;
  } catch {
    return null;
  }
}

/** Web: kirim permintaan akses; buktinya cookie HttpOnly, tanpa email dari klien. */
export async function sendAccessRequest(): Promise<AccessRequestResult> {
  const response = await fetch('/auth/access-request', {
    method: 'POST',
    headers: { ...CSRF_HEADERS, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (response.status === 401) return 'expired';
  if (!response.ok) return 'failed';
  const { status } = (await response.json()) as { status?: unknown };
  return status === 'sent' || status === 'cooldown' ? status : 'failed';
}
