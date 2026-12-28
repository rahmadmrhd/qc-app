import type { AccessRequestResult } from '@countrylock/bridge-contract';
import { useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

const RESULT_MESSAGES: Record<AccessRequestResult, string> = {
  sent: 'Permintaan akses terkirim. Tunggu persetujuan admin, lalu masuk lagi.',
  cooldown: 'Permintaan sebelumnya ditolak. Anda bisa meminta lagi setelah 24 jam.',
  expired: 'Bukti login kedaluwarsa. Masuk lagi dengan Google, lalu kirim permintaan.',
  failed: 'Permintaan belum terkirim. Coba lagi.',
};

/** Tawaran mengirim permintaan akses untuk email Google yang baru ditolak. */
export function AccessRequestOffer({
  email,
  send,
}: {
  email: string;
  send: () => Promise<AccessRequestResult>;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AccessRequestResult | null>(null);

  async function submit() {
    setBusy(true);
    try {
      setResult(await send());
    } catch {
      setResult('failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Alert color={result === 'sent' ? 'success' : 'warning'} icon={false}>
      <AlertTitle>Email belum terdaftar</AlertTitle>
      <AlertDescription className="space-y-2">
        <p className="break-all">
          {result ? RESULT_MESSAGES[result] : `Kirim permintaan akses untuk ${email}?`}
        </p>
        {result === null || result === 'failed' ? (
          <Button type="button" className="w-full" disabled={busy} onClick={() => void submit()}>
            {busy ? 'Mengirim…' : 'Kirim permintaan akses'}
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
