import type { SerialDto, SerialQcResultSummaryDto } from '@shared/contract';
import {
  hasNote,
  PASSFAIL_NO,
  PASSFAIL_YES,
  passfailDisplay,
  type QcAnswers,
  type QcFormField,
  qcNoteKey,
} from '@shared/qc-form';
import { useQuery } from '@tanstack/react-query';
import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import { ACTIONS, ActionButton } from '@/components/action-button';
import { ImageViewer } from '@/components/image-viewer/image-viewer';
import { type ViewAction, ViewSection } from '@/components/page/view-page';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useMe } from '@/modules/auth/use-me';
import { fileViewerSource } from '@/modules/files/file-viewer-source';
import { useFileUrl } from '@/modules/files/queries';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import { AnswerMarkdown } from '@/modules/qcform/components/answer-markdown';
import { indentedKeys } from '@/modules/qcform/lib/fields';
import { formatDay } from '../lib/labels';
import { VERDICT_LABEL } from '../lib/qc-form';
import { type QcResultActions, useQcResultActions } from '../lib/use-qc-result-actions';
import { serialDetailQueryOptions, serialQcResultQueryOptions } from '../queries';

/** Selang polling status PDF selama `pending` (hanya saat tab terlihat). */
export const QC_PDF_POLL_MS = 5000;

const EMPTY = '-';

/** Teks jawaban satu isian untuk tampilan baca-saja: pilihan banyak digabung koma, angka + satuan, kosong `-`. */
export function answerText(field: QcFormField, answers: QcAnswers): string {
  const value = answers[field.key];
  if (value === undefined) return EMPTY;
  const text = Array.isArray(value) ? value.join(', ') : value;
  if (text.trim() === '') return EMPTY;
  if (field.type === 'number' && field.unit !== '') return `${text} ${field.unit}`;
  if (field.type === 'date') return formatDay(text);
  if (field.type === 'passfail') return passfailDisplay(field, text);
  return text;
}

/** Catatan Markdown isian Yes/No dari jawaban; kosong bila tak ada. */
function noteMarkdown(field: QcFormField, answers: QcAnswers): string {
  if (!hasNote(field)) return '';
  const value = answers[qcNoteKey(field.key)];
  return typeof value === 'string' ? value.trim() : '';
}

function answerClass(field: QcFormField, answers: QcAnswers): string {
  const stored = answers[field.key];
  if (field.type === 'passfail' && stored === PASSFAIL_YES) return 'font-medium text-success-text';
  if (field.type === 'passfail' && stored === PASSFAIL_NO)
    return 'font-medium text-destructive-text';
  return 'font-medium text-foreground';
}

/**
 * Tabel jawaban hanya-baca, berurut menurut `fields` (definisi versi yang dipakai hasil itu): judul seksi menjadi baris
 * judul, Lulus/Gagal berwarna. Dipakai detail Serial dan halaman publik. Teks selalu dirender sebagai teks (bukan markup).
 */
export function QcAnswerTable({
  fields,
  answers,
}: {
  fields: readonly QcFormField[];
  answers: QcAnswers;
}) {
  const indented = indentedKeys(fields);
  if (fields.length === 0)
    return <p className="text-sm text-muted-foreground">Form ini tanpa isian.</p>;
  return (
    <table aria-label="Jawaban form QC" className="w-full text-sm">
      <tbody>
        {fields.map((field) => {
          const indent = indented.has(field.key);
          if (field.type === 'section') {
            return (
              <tr key={field.key}>
                <th
                  colSpan={2}
                  scope="colgroup"
                  className="border-b pt-3 pb-0.5 text-left text-xs font-semibold uppercase tracking-wide text-foreground"
                >
                  {field.label}
                </th>
              </tr>
            );
          }
          const text = answerText(field, answers);
          const note = noteMarkdown(field, answers);
          return (
            <tr key={field.key} className="border-b border-dashed align-top">
              <th
                scope="row"
                className={`w-2/5 py-1.5 pr-3 text-left font-normal text-foreground ${indent ? 'pl-4' : ''}`}
              >
                {field.label}
              </th>
              <td
                className={`whitespace-pre-line break-words py-1.5 ${answerClass(field, answers)}`}
              >
                {field.type === 'textarea' && text !== EMPTY ? (
                  <AnswerMarkdown source={text} className="whitespace-normal" />
                ) : (
                  text
                )}
                {note !== '' ? (
                  <div className="mt-1 whitespace-normal text-xs font-normal text-foreground">
                    <span className="font-medium">{field.noteLabel?.trim() || 'Catatan'}:</span>
                    <MarkdownView source={note} />
                  </div>
                ) : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Lencana hasil: Lolos (success) atau Tidak lolos (destructive). */
export function QcVerdictBadge({ verdict }: { verdict: 'pass' | 'fail' }) {
  return (
    <Badge variant="soft" color={verdict === 'pass' ? 'success' : 'destructive'}>
      {VERDICT_LABEL[verdict]}
    </Badge>
  );
}

function PdfStatus({
  state,
  available,
  regenerate,
  actions,
}: {
  state: SerialQcResultSummaryDto['pdfState'];
  available: boolean;
  regenerate: QcResultActions['regenerate'] | undefined;
  actions: readonly ViewAction[];
}) {
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      <p className="mb-1 font-medium">Berkas PDF</p>
      {state === 'pending' ? (
        <div className="space-y-1">
          <p role="status" className="flex items-center gap-1.5 text-muted-foreground">
            <LoaderCircle aria-hidden className="size-3.5 animate-spin" />{' '}
            {available ? 'Sedang dibuat ulang' : 'Sedang dibuat'}
          </p>
          {available ? (
            <p className="text-xs text-muted-foreground">
              PDF sebelumnya masih bisa dicetak dan diunduh.
            </p>
          ) : null}
        </div>
      ) : null}
      {state === 'ready' ? (
        <p className="flex items-center gap-1.5 text-success-text">
          <span aria-hidden className="size-2 rounded-full bg-success" /> Siap dicetak dan diunduh
        </p>
      ) : null}
      {state === 'failed' ? (
        <div className="space-y-2">
          <p role="alert" className="flex items-start gap-1.5 text-destructive-text">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {available
              ? 'PDF gagal dibuat ulang. PDF sebelumnya masih bisa dicetak dan diunduh; coba buat ulang lagi.'
              : 'PDF gagal dibuat. Hasil di bawah tetap tersimpan; coba buat ulang PDF-nya.'}
          </p>
          {regenerate?.available ? (
            <ActionButton
              action="refresh"
              label="Buat ulang PDF"
              size="sm"
              variant="outline"
              color="primary"
              busy={regenerate.busy}
              onClick={regenerate.run}
            />
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {actions
          .filter((item) => (item.id === 'qc-print' || item.id === 'qc-download') && !item.hidden)
          .map((item) => (
            <ActionButton
              key={item.id}
              action={item.action}
              label={item.label ?? ACTIONS[item.action].label}
              size="sm"
              busy={item.busy ?? false}
              disabled={item.disabled ?? false}
              onClick={item.onSelect}
              {...(item.disabledReason ? { title: item.disabledReason } : {})}
            />
          ))}
      </div>
    </div>
  );
}

async function copyLink(url: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(url);
    toast.success('Tautan publik disalin');
  } catch {
    toast.error('Tautan belum bisa disalin. Salin manual dari kolom tautan.');
  }
}

function PublicLinkRow({ url }: { url: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
      <span className="font-medium">Tautan publik</span>
      <span className="min-w-0 flex-1 select-all truncate font-mono text-xs text-muted-foreground">
        {url}
      </span>
      <ActionButton
        action="copy"
        size="sm"
        variant="outline"
        color="secondary"
        aria-label="Salin tautan publik"
        onClick={() => copyLink(url)}
      />
    </div>
  );
}

/** Satu hasil Form QC: nama form + versi, lencana, catatan tidak lolos, tabel jawaban, status PDF, tautan publik. */
export function QcResultCard({
  result,
  regenerate,
  actions = [],
  extra,
}: {
  result: SerialQcResultSummaryDto;
  regenerate?: QcResultActions['regenerate'] | undefined;
  /** Aksi hasil (`useQcResultActions().items`); hanya Cetak dan Unduh yang ditampilkan di samping status PDF. */
  actions?: readonly ViewAction[];
  /** Konten tambahan di bawah status (mis. foto bukti pada dialog hasil lama). */
  extra?: ReactNode;
}) {
  return (
    <div className="space-y-4 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">
          {result.formName}{' '}
          <span className="font-normal text-muted-foreground">· versi {result.version}</span>
        </p>
        <QcVerdictBadge verdict={result.verdict} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <PdfStatus
          state={result.pdfState}
          available={result.pdfAvailable}
          regenerate={regenerate}
          actions={actions}
        />
        {result.publicUrl ? <PublicLinkRow url={result.publicUrl} /> : null}
      </div>
      {result.verdict === 'fail' && result.failNote.trim() !== '' ? (
        <div
          role="note"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm"
        >
          <p className="font-medium text-destructive-text">Catatan tidak lolos</p>
          <p className="whitespace-pre-line break-words">{result.failNote}</p>
        </div>
      ) : null}
      <QcAnswerTable fields={result.fields} answers={result.answers} />
      {extra}
    </div>
  );
}

/**
 * Bagian "Hasil QC" di detail Serial: hasil form TERBARU (`serial.qcResult`); tanpa hasil, tidak dirender. Selama PDF
 * `pending`, detail serial disegarkan tiap `QC_PDF_POLL_MS` (react-query berhenti saat tab tersembunyi) sampai `ready`
 * atau `failed`. Aksi Cetak/Unduh/Buat ulang/Cabut ada di header halaman (`useQcResultActions`); tombol Buat ulang di sini
 * hanya muncul saat PDF gagal.
 */
export function QcResultSection({
  serial,
  regenerate,
  actions = [],
}: {
  serial: SerialDto;
  regenerate?: QcResultActions['regenerate'];
  actions?: readonly ViewAction[];
}) {
  const result = serial.qcResult;
  const pending = result?.pdfState === 'pending';
  useQuery({
    ...serialDetailQueryOptions(serial.id),
    enabled: pending,
    refetchInterval: pending ? QC_PDF_POLL_MS : false,
    refetchIntervalInBackground: false,
  });
  if (!result) return null;
  return (
    <ViewSection title="Hasil QC">
      <QcResultCard result={result} regenerate={regenerate} actions={actions} />
    </ViewSection>
  );
}

function QcPhotos({ photos }: { photos: readonly { id: string; label: string }[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      {photos.map((photo) => (
        <QcPhoto key={photo.id} {...photo} onOpen={() => setOpen(photo.id)} />
      ))}
      <ImageViewer
        items={photos.map((photo) => ({
          key: photo.id,
          title: photo.label,
          ...fileViewerSource(photo.id),
        }))}
        activeKey={open}
        onActiveKeyChange={setOpen}
      />
    </>
  );
}

function QcPhoto({ id, label, onOpen }: { id: string; label: string; onOpen: () => void }) {
  const { url, isLoading } = useFileUrl(id, 640);
  return (
    <figure className="relative aspect-[4/3] overflow-hidden rounded-lg border bg-muted/30">
      <button
        type="button"
        aria-label={`Lihat ${label}`}
        onClick={onOpen}
        className="block size-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {isLoading ? (
          <span className="block size-full animate-pulse bg-muted" />
        ) : url ? (
          <img src={url} alt={label} className="size-full object-cover" />
        ) : (
          <span className="flex size-full items-center justify-center text-xs text-muted-foreground">
            Foto tidak tersedia
          </span>
        )}
      </button>
      <figcaption className="pointer-events-none absolute left-1.5 top-1.5 rounded bg-black/60 px-1.5 text-[10px] text-white">
        {label}
      </figcaption>
    </figure>
  );
}

/**
 * Dialog "Lihat hasil" untuk hasil yang bukan terbaru (dari kejadian linimasa dengan `qcResultId`): memuat
 * `serialQcResults.get`, lengkap dengan foto bukti, dan aksi Cetak/Unduh lewat id hasil itu.
 */
export function QcResultDialog({
  serial,
  resultId,
  onClose,
}: {
  serial: SerialDto;
  resultId: string;
  onClose: () => void;
}) {
  const me = useMe();
  const query = useQuery({
    ...serialQcResultQueryOptions(resultId),
    refetchInterval: (query) => (query.state.data?.pdfState === 'pending' ? QC_PDF_POLL_MS : false),
    refetchIntervalInBackground: false,
  });
  const result = query.data;
  const actions = useQcResultActions({ me, serial, result });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl lg:max-w-5xl" size="full-on-phone">
        <DialogHeader>
          <DialogTitle>Hasil QC</DialogTitle>
          <DialogDescription>
            {result
              ? `${result.serials.join(' / ')} · ${result.itemLabel} · diuji ${formatDay(result.testDate)}`
              : 'Memuat hasil form QC'}
          </DialogDescription>
        </DialogHeader>
        {query.isPending ? <p className="text-sm text-muted-foreground">Memuat…</p> : null}
        {query.isError ? (
          <p role="alert" className="text-sm text-destructive-text">
            Hasil QC belum bisa dimuat. Tutup dialog ini lalu coba lagi.
          </p>
        ) : null}
        {result ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-start gap-2">
              {actions.items
                .filter(
                  (item) => !item.hidden && item.id !== 'qc-print' && item.id !== 'qc-download',
                )
                .map((item) => (
                  <div key={item.id} className="flex flex-col gap-1">
                    <ActionButton
                      action={item.action}
                      label={item.label ?? ACTIONS[item.action].label}
                      size="sm"
                      busy={item.busy ?? false}
                      disabled={item.disabled ?? false}
                      onClick={item.onSelect}
                    />
                    {item.disabled && item.disabledReason ? (
                      <span className="text-xs text-muted-foreground">{item.disabledReason}</span>
                    ) : null}
                  </div>
                ))}
            </div>
            <QcResultCard
              result={result}
              regenerate={actions.regenerate}
              actions={actions.items}
              extra={
                result.photos.length > 0 ? (
                  <section aria-label="Foto bukti" className="space-y-2">
                    <h3 className="text-sm font-semibold">Foto bukti</h3>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      <QcPhotos photos={result.photos} />
                    </div>
                  </section>
                ) : null
              }
            />
          </div>
        ) : null}
        {actions.dialog}
      </DialogContent>
    </Dialog>
  );
}
