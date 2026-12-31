// `/serial/new` di aplikasi desktop memakai draft bersama Country Lock: pemiliknya tetap runtime (`useDraftRows`), halaman
// ini hanya meminjamnya. Sengaja hanya mengimpor `runtime-store` agar kode Country Lock tak ikut bundel peramban.

import { useEffect, useRef } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useMe } from '@/modules/auth/use-me';
import { RecordPage, type RecordPageProps } from '@/modules/serial/components/record-page';
import { clearDraft, loadDraft, saveDraft } from '@/modules/serial/lib/draft-store';
import { useCountryLockRuntime, wantCountryLock } from '../lib/runtime-store';
import type { DraftRows } from '../use-draft-rows';

/** Draft localStorage lama akun ini masuk ke draft bersama sekali; yang belum tersimpan atau tak muat tetap di tempatnya. */
function useLegacyDraft(draft: DraftRows | undefined) {
  const me = useMe();
  const done = useRef(false);
  const ready = draft?.status === 'ready';
  const absorb = draft?.absorb;
  useEffect(() => {
    // Tanpa bukti akun (mis. offline) pemindahan ditunda: baris tak boleh kehilangan pencatatnya.
    if (!ready || !absorb || !me.recorder || done.current) return;
    const legacy = loadDraft(me.email);
    if (legacy.length === 0) return;
    done.current = true;
    const recorder = { name: me.name, email: me.email, proof: me.recorder };
    void absorb(legacy.map((row) => ({ ...row, recorder }))).then((left) => {
      if (left === null) return;
      if (left.length === 0) clearDraft(me.email);
      else saveDraft(me.email, left);
    });
  }, [ready, absorb, me.email, me.name, me.recorder]);
}

export function SharedDraftRecordPage({
  onUnsavedChange,
  ...props
}: Omit<RecordPageProps, 'draft'> & { onUnsavedChange(unsaved: boolean): void }) {
  useEffect(() => wantCountryLock(), []);
  const core = useCountryLockRuntime();
  const draft = core?.draft;
  const saveFailed = draft?.saveFailed === true;
  useEffect(() => onUnsavedChange(saveFailed), [onUnsavedChange, saveFailed]);
  useLegacyDraft(draft);

  if (draft?.status === 'error') {
    return (
      <Alert color="destructive">
        <AlertDescription>{draft.error}</AlertDescription>
      </Alert>
    );
  }
  if (!core || draft?.status !== 'ready') {
    return (
      <p role="status" className="text-muted-foreground text-sm">
        Memuat draft…
      </p>
    );
  }
  return (
    <RecordPage
      {...props}
      draft={{
        rows: draft.rows,
        replace: draft.replace,
        saveFailed,
        proof: core.draftProof,
        saved: draft.saved,
      }}
    />
  );
}
