import { CL_TEXT_MAX_BYTES, hiddenCharLine, hiddenCharMessage } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { formatBytes } from '@/components/file-dialog/accept';
import { PageContent } from '@/components/page/page-container';
import { DetailList, ViewMeta, ViewPage } from '@/components/page/view-page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { formatStamp } from '@/lib/format-stamp';
import { isStaleSaveError } from '@/modules/sticker/lib/stale';
import { areaOf } from '../lib/file-tree';
import { ROLE_LABELS } from '../lib/labels';
import { languageOf } from '../lib/language';
import { fileQueryOptions, useAfterUpload, useSaveFile } from '../queries';
import { BinaryUploadDialog } from './binary-upload';
import { CodeEditor } from './code-editor';
import { HistoryPanel } from './history-panel';
import { OperationDialog, type OperationIntent } from './operation-dialog';
import { ScriptPanel } from './script-panel';
import { UsedBy } from './used-by';

const MESSAGE_MAX = 200;
const UNSAVED_REASON = 'Simpan atau buang perubahan dulu';
const OPERATIONS = ['rename', 'move', 'delete'] as const;

/** Berkas tak ada (atau sudah dihapus): server menjawab `NOT_FOUND` seragam. */
function isMissing(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN');
}

/** Versi server yang menjadi dasar suntingan: dikirim sebagai `baseSeq` dan `If-Match` saat menyimpan. */
interface Base {
  seq: number;
  updatedAt: string;
  text: string;
}

export interface FileEditorPageProps {
  fileId: string;
  /** Kembali ke daftar berkas (juga setelah menghapus). */
  onBack: () => void;
}

/**
 * View satu berkas draf (kit CRUD, `ViewPage`): tab "Isi" (editor + catatan perubahan; hanya berkas teks) dan
 * "Riwayat" (revisi, perbandingan, kembalikan). Simpan mengirim `baseSeq` dan `If-Match`; bila orang lain sudah
 * menyimpan lebih dulu (412), suntingan di editor TIDAK ditimpa: dialog menawarkan memuat ulang (membuang suntingan)
 * atau tetap di sini. `settings.json` hanya dibaca di sini; ia diubah lewat form Pengaturan Router.
 */
export function FileEditorPage({ fileId, onBack }: FileEditorPageProps) {
  const detail = useQuery(fileQueryOptions(fileId));
  const save = useSaveFile();
  const afterUpload = useAfterUpload();
  const file = detail.data;
  const [base, setBase] = useState<Base | null>(null);
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const [stale, setStale] = useState(false);
  const [operation, setOperation] = useState<OperationIntent['type'] | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const dirty = base !== null && text !== base.text;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const baseRef = useRef<Base | null>(null);
  baseRef.current = base;
  // `isPending` baru terbaca pada render berikutnya: dua Ctrl+S beruntun harus tetap satu kiriman.
  const sending = useRef(false);
  useUnsavedChanges(dirty);

  // Memasang versi server ke editor saat pertama dimuat, dan saat berubah selama belum ada suntingan lokal.
  useEffect(() => {
    if (!file || file.text === null) return;
    const current = baseRef.current;
    const sameVersion =
      current !== null && current.seq === file.headRev && current.updatedAt === file.updatedAt;
    if (current !== null && (dirtyRef.current || sameVersion)) return;
    setBase({ seq: file.headRev, updatedAt: file.updatedAt, text: file.text });
    setText(file.text);
  }, [file]);

  if (detail.isPending) {
    return (
      <PageContent>
        <p className="text-sm text-muted-foreground">Memuat…</p>
      </PageContent>
    );
  }
  if (detail.isError || !file) {
    const missing = isMissing(detail.error);
    return (
      <PageContent className="space-y-4">
        <h1 className="text-2xl font-semibold">
          {missing ? 'Berkas tidak ditemukan' : 'Berkas tidak dapat dimuat'}
        </h1>
        {missing ? null : (
          <p role="alert" className="text-sm text-destructive-text">
            {describeError(detail.error)}
          </p>
        )}
        <Button variant="outline" color="primary" onClick={onBack}>
          Kembali ke daftar berkas
        </Button>
      </PageContent>
    );
  }

  const isText = file.kind === 'text';
  const settingsFile = file.role === 'settings';
  const language = languageOf(file.path);
  const textBytes = isText ? new TextEncoder().encode(text).length : 0;
  const tooLarge = textBytes > CL_TEXT_MAX_BYTES;
  // `settings.json` belum dicakup aturan karakter tersembunyi (spek 2026-12-04 §7.10).
  const hidden = isText && !settingsFile ? hiddenCharLine(text) : null;
  const canSave = isText && !settingsFile && base !== null && dirty && !tooLarge && hidden === null;
  const blockedReason =
    hidden !== null
      ? hiddenCharMessage(hidden)
      : dirty
        ? 'Isi terlalu besar'
        : 'Belum ada perubahan';

  const submit = () => {
    if (!base || !canSave || sending.current) return;
    sending.current = true;
    const note = message.trim();
    save.mutate(
      {
        path: file.path,
        role: file.role,
        text,
        ...(note === '' ? {} : { message: note }),
        baseSeq: base.seq,
        expectedUpdatedAt: base.updatedAt,
      },
      {
        onSuccess: (saved) => {
          setBase({
            seq: saved.headRev,
            updatedAt: saved.updatedAt,
            text: saved.text ?? text,
          });
          setMessage('');
          toast.success(`Revisi ${saved.headRev} disimpan`);
        },
        onError: (error) => {
          if (isStaleSaveError(error)) setStale(true);
          else toast.error(describeError(error));
        },
        onSettled: () => {
          sending.current = false;
        },
      },
    );
  };

  /** Ctrl+S di editor: sama dengan tombol Simpan; bila belum bisa, alasannya disebut. */
  const saveShortcut = () => {
    if (settingsFile) toast.info('settings.json hanya dibaca');
    else if (!canSave) toast.info(blockedReason);
    else submit();
  };

  const reload = async () => {
    const fresh = await detail.refetch();
    const data = fresh.data;
    if (data && data.text !== null) {
      setBase({ seq: data.headRev, updatedAt: data.updatedAt, text: data.text });
      setText(data.text);
      setMessage('');
    }
    setStale(false);
  };

  const info = (
    <DetailList
      items={[
        { label: 'Nama berkas', value: <code>{file.path}</code> },
        { label: 'Peran', value: ROLE_LABELS[file.role] },
        { label: 'Revisi terbaru', value: `Revisi ${file.headRev}` },
        { label: 'Ukuran', value: formatBytes(file.size) },
        {
          label: 'Dipakai oleh',
          value: <UsedBy file={file} />,
          hidden: file.role !== 'router' || file.usedBy === undefined,
        },
        {
          label: 'sha256',
          value: <code className="break-all text-xs">{file.sha256}</code>,
          hidden: isText,
        },
      ]}
    />
  );

  const editTab = (
    <div className="space-y-3">
      <UsedBy file={file} />
      {settingsFile ? (
        <Alert color="info">
          <AlertDescription>
            settings.json diubah lewat halaman{' '}
            <Link to="/countrylock/profiles" className="underline">
              Profil
            </Link>{' '}
            (profil per Merk) dan{' '}
            <Link to="/countrylock/settings" className="underline">
              Pengaturan Router
            </Link>{' '}
            (router jump dan jaringan). Di sini hanya dibaca; tab Riwayat dapat mengembalikan revisi
            lama.
          </AlertDescription>
        </Alert>
      ) : null}
      {tooLarge ? (
        <Alert color="destructive">
          <AlertDescription>
            Isi berkas {formatBytes(textBytes)} melebihi batas {formatBytes(CL_TEXT_MAX_BYTES)}.
          </AlertDescription>
        </Alert>
      ) : null}
      {hidden === null ? null : (
        <Alert color="destructive">
          <AlertDescription>{hiddenCharMessage(hidden)}</AlertDescription>
        </Alert>
      )}
      <CodeEditor
        value={text}
        onChange={setText}
        language={language}
        readOnly={settingsFile}
        label={`Isi ${file.path}`}
        onSave={saveShortcut}
      />
      {/* Menunggu isi terpasang (`base`): editor yang masih kosong tak boleh dinilai sebagai skrip kosong. */}
      {file.role === 'script' && base !== null ? (
        <ScriptPanel path={file.path} text={text} canEdit />
      ) : null}
      {settingsFile ? null : (
        <div className="space-y-1.5">
          <Label htmlFor="cl-save-message">Catatan perubahan (opsional)</Label>
          <Input
            id="cl-save-message"
            value={message}
            maxLength={MESSAGE_MAX}
            placeholder="Apa yang diubah dan kenapa"
            onChange={(event) => setMessage(event.target.value)}
          />
        </div>
      )}
    </div>
  );

  const historyTab = (
    <div className="space-y-4">
      {isText ? null : info}
      <HistoryPanel fileId={file.id} kind={file.kind} language={language} canEdit />
    </div>
  );

  return (
    <>
      <ViewPage
        title={file.path}
        badge={
          <span className="inline-flex items-center gap-2">
            <Badge variant="soft" color="secondary">
              {ROLE_LABELS[file.role]}
            </Badge>
            {dirty ? (
              <Badge variant="soft" color="warning">
                Belum disimpan
              </Badge>
            ) : null}
          </span>
        }
        actionItems={[
          {
            id: 'save',
            action: 'save',
            primary: true,
            hidden: !isText || settingsFile,
            busy: save.isPending,
            disabled: !canSave,
            ...(canSave || !isText ? {} : { disabledReason: blockedReason }),
            onSelect: submit,
          },
          {
            id: 'upload',
            action: 'upload',
            label: 'Ganti berkas',
            primary: true,
            hidden: isText,
            onSelect: () => setUploadOpen(true),
          },
          // Operasi berkas membaca revisi tersimpan, jadi suntingan yang belum disimpan harus selesai dulu.
          ...OPERATIONS.map((type) => ({
            id: type,
            action: type,
            hidden: settingsFile,
            disabled: dirty,
            ...(dirty ? { disabledReason: UNSAVED_REASON } : {}),
            onSelect: () => setOperation(type),
          })),
        ]}
        tabs={
          isText
            ? [
                { id: 'isi', label: 'Isi', content: editTab },
                { id: 'riwayat', label: 'Riwayat', content: historyTab },
              ]
            : [{ id: 'riwayat', label: 'Riwayat', content: historyTab }]
        }
        aside={<ViewMeta updatedBy={file.updatedBy} updatedAt={file.updatedAt} />}
      />
      <AlertDialog open={stale} onOpenChange={(open) => !open && setStale(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Berkas diubah orang lain</AlertDialogTitle>
            <AlertDialogDescription>
              Orang lain menyimpan revisi baru sejak Anda membuka berkas ini, jadi suntingan Anda
              belum disimpan. Suntingan tetap ada di editor sampai Anda memuat ulang. Muat ulang
              akan membuang suntingan dan menampilkan revisi terbaru ({formatStamp(file.updatedAt)}
              ).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Tetap di sini</AlertDialogCancel>
            <AlertDialogAction color="destructive" onClick={() => void reload()}>
              Muat ulang (buang suntingan saya)
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <OperationDialog
        intent={
          operation === null
            ? null
            : {
                type: operation,
                target: { kind: 'file', id: file.id },
                area: areaOf(file),
                path: file.path,
              }
        }
        onOpenChange={(next) => {
          if (!next) setOperation(null);
        }}
        onDone={() => {
          if (operation === 'delete') onBack();
        }}
      />
      <BinaryUploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        target={file}
        onUploaded={afterUpload}
      />
    </>
  );
}
