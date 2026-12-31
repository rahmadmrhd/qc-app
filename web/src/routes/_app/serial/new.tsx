import { createFileRoute, useBlocker } from '@tanstack/react-router';
import { useCallback, useRef, useState } from 'react';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { leaveBlocker } from '@/lib/leave-blocker';
import { getBridge } from '@/lib/platform';
import { requirePermission } from '@/modules/auth/permissions';
import { SharedDraftRecordPage } from '@/modules/countrylock/components/shared-draft-record-page';
import { LeaveProofDialog } from '@/modules/serial/components/leave-proof-dialog';
import { RecordPage, type RecordPageHandle } from '@/modules/serial/components/record-page';
import {
  leaveMode,
  shouldBlockLeave,
  shouldWarnBeforeUnload,
} from '@/modules/serial/lib/leave-guard';

export const Route = createFileRoute('/_app/serial/new')({
  staticData: { crumb: 'Tambah', pageWidth: 'full', locationAware: true },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'serial', 'edit'),
  component: NewSerialRoute,
});

const LEAVE_MESSAGE =
  'Masih ada serial di draft yang belum disimpan. Draft tersimpan otomatis di perangkat ini. Tetap keluar dari halaman?';
// Desktop: draft bersama tidak hilang saat pindah halaman; hanya penyimpanan yang gagal yang perlu ditahan.
const UNSAVED_MESSAGE = 'Draft belum tersimpan di komputer ini. Tetap keluar dari halaman?';

function NewSerialRoute() {
  const dirty = useRef(false);
  const hasProof = useRef(false);
  const page = useRef<RecordPageHandle | null>(null);
  const [saving, setSaving] = useState(false);
  const stack = useStackNavigation();
  const desktop = getBridge() !== null;
  const onUnsavedChange = useCallback((unsaved: boolean) => {
    dirty.current = unsaved;
  }, []);
  // Draft biasa: konfirmasi bawaan peramban seperti semula. Draft berfoto bukti ditangani penjaga kedua (dialog).
  useBlocker({
    shouldBlockFn: leaveBlocker(
      () =>
        leaveMode(dirty.current, hasProof.current) === 'confirm' &&
        shouldBlockLeave(true, () => window.confirm(desktop ? UNSAVED_MESSAGE : LEAVE_MESSAGE)),
    ),
    // Menutup tab/memuat ulang tetap diperingatkan (juga saat ada foto).
    enableBeforeUnload: () => shouldWarnBeforeUnload(dirty.current),
  });
  const blocker = useBlocker({
    shouldBlockFn: leaveBlocker(() => leaveMode(dirty.current, hasProof.current) === 'dialog'),
    withResolver: true,
  });

  async function saveThenLeave() {
    if (blocker.status !== 'blocked' || saving) return;
    const { proceed, reset } = blocker;
    setSaving(true);
    try {
      const saved = (await page.current?.save()) ?? false;
      if (saved) {
        // Draft sudah kosong: lanjutkan ke tujuan semula tanpa menahan lagi.
        dirty.current = false;
        hasProof.current = false;
        proceed();
      } else {
        // Ada baris gagal/belum lengkap: tetap di halaman agar hasilnya terlihat di tabel.
        reset();
      }
    } catch {
      reset();
    } finally {
      setSaving(false);
    }
  }

  const pageProps = {
    // `FormPage` (keputusan pemilik 2026-11-21): judul, Batal, dan Simpan di bar judul yang menempel; di ponsel bar
    // bawah memuat Batal, Simpan, kamera, dan Impor/Ekspor. Batal lewat navigasi biasa, jadi penjaga keluar berlaku.
    frame: {
      title: 'Catat Serial Number',
      formId: 'serial-record-form',
      onCancel: () => stack.pop({ to: '/serial' }),
    },
    handleRef: page,
    // Semua baris tersimpan: kembali ke daftar tanpa konfirmasi keluar (draft sudah kosong).
    onAllSaved: () => {
      dirty.current = false;
      stack.replace({ to: '/serial' });
    },
  };

  return (
    <>
      {desktop ? (
        <SharedDraftRecordPage {...pageProps} onUnsavedChange={onUnsavedChange} />
      ) : (
        <RecordPage
          {...pageProps}
          onDirtyChange={(value) => {
            dirty.current = value;
          }}
          onProofChange={(value) => {
            hasProof.current = value;
          }}
        />
      )}
      <LeaveProofDialog
        open={blocker.status === 'blocked'}
        saving={saving}
        onSave={() => void saveThenLeave()}
        onLeave={() => blocker.status === 'blocked' && blocker.proceed()}
        onStay={() => blocker.status === 'blocked' && blocker.reset()}
      />
    </>
  );
}
