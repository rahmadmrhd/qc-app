import type { SerialCaseDto, SerialEventDto } from '@shared/contract';
import {
  WAREHOUSE_READY_NOTE,
  WAREHOUSE_SOURCE,
  warehouseRecordedNote,
} from '@shared/serial-warehouse';
import { readSerialInject, type SerialInject, type SerialStatus } from '@shared/serials';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Components } from 'react-markdown';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useFileUrl } from '@/modules/files/queries';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import {
  EVENT_LABEL,
  FIELD_LABEL,
  formatDay,
  formatStamp,
  legEventLabel,
  TEAM_LABEL,
} from '../lib/labels';
import { noteSummary } from '../lib/note-summary';
import { CaseCard } from './case-card';
import { ProofBadge, ProofProblemBadge } from './proof-badge';
import { ProofGallery } from './proof-gallery';
import { type PhotoGroup, PhotoLightbox } from './report-timeline-list';

/** Ringkasan stiker pada kejadian `recorded`: nama dan jumlah dari `data.stickers` (tanpa angka stok). */
function recordedStickers(event: SerialEventDto): string[] {
  if (event.type !== 'recorded') return [];
  const list = event.data.stickers;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry): string[] => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { name, qty } = entry as { name?: unknown; qty?: unknown };
    return typeof name === 'string' && typeof qty === 'number' ? [`${name} ×${qty}`] : [];
  });
}

function recordedLocation(event: SerialEventDto): string {
  if (event.type !== 'recorded') return '';
  const name = event.data.locationName;
  return typeof name === 'string' ? name : '';
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Perpindahan BU pada cek ulang lolos (`data.bu = { fromCode, toCode }`, hanya bila BU berubah); selain itu `null`. */
function buMove(data: SerialEventDto['data']): string | null {
  const bu = data.bu;
  if (typeof bu !== 'object' || bu === null) return null;
  const { fromCode, toCode } = bu as { fromCode?: unknown; toCode?: unknown };
  if (typeof fromCode !== 'string' || typeof toCode !== 'string') return null;
  return `Pindah BU: ${fromCode || '—'} → ${toCode || '—'}`;
}

/** Tahap diagnosis (`data.stage`); kejadian lama tanpa `stage` tidak menampilkan baris tahap. */
const DIAGNOSIS_STAGE_LABEL: Record<string, string> = {
  diagnosis: 'Diagnosis',
  repairing: 'Sedang diperbaiki',
  done: 'Selesai, kembali ke QC untuk cek ulang',
};

const INJECT_OUTCOME: Record<SerialInject['outcome'], string> = {
  success: 'berhasil',
  failed: 'gagal, perlu dicek ulang',
  cancelled: 'dibatalkan',
};

/** "Inject Country Lock berhasil: negara Indonesia, firmware AC, ether3 (24 Des 2026 10.00)". */
function injectDetail(inject: SerialInject): string {
  const parts = [
    inject.country && `negara ${inject.country}`,
    inject.model,
    inject.firmware && `firmware ${inject.firmware}`,
    inject.interface,
  ].filter((part) => part !== '');
  const info = parts.length > 0 ? `: ${parts.join(', ')}` : '';
  return `Inject Country Lock ${INJECT_OUTCOME[inject.outcome]}${info} (${formatStamp(inject.at)})`;
}

/** Judul kartu: kirim/terima menurut leg, selain itu label jenis riwayat. */
function eventTitle(event: SerialEventDto): string {
  if (event.type === 'send' || event.type === 'receive') {
    return legEventLabel(event.type, event.data.leg);
  }
  if (event.type === 'recorded' && event.data.source === WAREHOUSE_SOURCE) {
    if (event.data.mode === 'ready') return WAREHOUSE_READY_NOTE;
    const orderNumber = text(event.data.orderNumber);
    return orderNumber ? warehouseRecordedNote(orderNumber) : 'Dicatat Gudang';
  }
  if (event.type === 'recorded' || event.type === 'recheck') {
    if (event.data.historyOnly) return `Dicatat di BU ${text(event.data.entryBuCode) || '—'}`;
    const deletedAt = restoredFrom(event.data);
    if (deletedAt) return restoredLabel(deletedAt);
    if (event.data.asNew) return 'Dicatat';
  }
  return EVENT_LABEL[event.type];
}

/** `data.restored = { deletedAt }`: serial dicatat lagi sesudah dihapus. */
function restoredFrom(data: SerialEventDto['data']): string {
  const restored = data.restored;
  if (typeof restored !== 'object' || restored === null) return '';
  return text((restored as { deletedAt?: unknown }).deletedAt);
}

const restoredLabel = (deletedAt: string) =>
  `Dicatat lagi sesudah dihapus ${formatStamp(deletedAt)}`;

/**
 * Rincian per jenis riwayat dari `data` (laporan, kirim/terima, hasil cek ulang). Bagian `damage` dan status Tidak lolos
 * hanya ada pada kejadian lama (sebelum alur laporan rusak dipangkas) dan tetap dirender apa adanya; `shipmentNote`
 * (catatan pengiriman) diisi pada kejadian kirim.
 */
function eventDetails(event: SerialEventDto): string[] {
  const { data } = event;
  const caseNumber = text(data.caseNumber);
  const damage = text(data.damage);
  const details: string[] = [];
  const inject = readSerialInject(data.inject);
  if (inject) details.push(injectDetail(inject));
  const restored = restoredFrom(data);
  if (restored && event.type !== 'recorded' && event.type !== 'recheck') {
    details.push(restoredLabel(restored));
  }
  if (data.historyOnly) details.push('Riwayat dari impor');
  const savedBy = text(data.savedBy);
  if (savedBy) details.push(`Disimpan oleh ${savedBy}`);
  switch (event.type) {
    case 'recorded':
      if (data.status === 'failed') {
        details.push(`Dicatat langsung sebagai Tidak lolos${damage ? `: ${damage}` : ''}`);
      }
      break;
    case 'report_failure': {
      details.push(`Laporan ${caseNumber || '—'} dibuka${damage ? `: ${damage}` : ''}`);
      // G5: catatan baris cek ulang disimpan di `data.note` (internal saja, tidak masuk `message` publik).
      const rowNote = text(data.note).trim();
      if (rowNote !== '' && rowNote !== event.message.trim()) {
        details.push(`Catatan cek ulang: ${rowNote}`);
      }
      break;
    }
    case 'identify_damage':
    case 'service_diagnosis': {
      const stage = DIAGNOSIS_STAGE_LABEL[text(data.stage)];
      if (stage) details.push(`Tahap: ${stage}`);
      if (damage) details.push(`Kerusakan: ${damage}`);
      if (caseNumber) details.push(`Laporan ${caseNumber}`);
      break;
    }
    case 'declare_broken':
      details.push(`Laporan ${caseNumber || '—'} ditutup: rusak`);
      break;
    case 'recheck_pass':
      if (caseNumber) details.push(`Laporan ${caseNumber} ditutup: lolos`);
      break;
    case 'recheck_fail':
      if (caseNumber) details.push(`Laporan ${caseNumber} masih terbuka`);
      if (damage) details.push(`Kerusakan: ${damage}`);
      break;
    case 'recheck':
      if (data.result === 'pass' || data.result === 'fail') {
        details.push(`Hasil: ${data.result === 'pass' ? 'Lolos' : 'Tidak lolos'}`);
      }
      break;
    case 'removed_from_report': {
      const reason = text(data.reason);
      details.push(`Dikeluarkan dari ${caseNumber || 'laporan'}${reason ? `: ${reason}` : ''}`);
      break;
    }
    case 'send':
    case 'receive': {
      const from = text(data.fromLocationName);
      const to = text(data.toLocationName);
      if (from || to) details.push(`${from || '—'} → ${to || '—'}`);
      const note = text(data.shipmentNote);
      if (note) details.push(`Catatan pengiriman: ${note}`);
      if (event.type === 'receive' && typeof data.daysInTransit === 'number') {
        details.push(
          data.daysInTransit === 0
            ? 'Diterima di hari yang sama'
            : `Lama di perjalanan: ${data.daysInTransit} hari`,
        );
      }
      break;
    }
    default:
      break;
  }
  if (['recorded', 'recheck', 'recheck_pass', 'report_failure'].includes(event.type)) {
    const move = buMove(data);
    if (move !== null) details.push(move);
  }
  return details;
}

const show = (value: string | null) => (value === null || value === '' ? '—' : value);

/** Catatan serial berbentuk Markdown: chip perubahan menampilkan ringkasan teks polosnya. */
const shownChange = (field: string, value: string | null) =>
  field === 'note' && value !== null ? noteSummary(value) : value;

function EventPhotoThumb({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  const { url, isLoading } = useFileUrl(id, 160);
  return (
    <button
      type="button"
      onClick={() => onOpen(id)}
      className="size-16 overflow-hidden rounded-md border bg-muted/30 transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {isLoading ? (
        <span className="block size-full animate-pulse bg-muted" />
      ) : url ? (
        <img src={url} alt="Foto kejadian" className="size-full object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center text-[10px] text-muted-foreground">
          Foto
        </span>
      )}
    </button>
  );
}

function eventPhotoIds(event: SerialEventDto): string[] {
  const raw = event.data.photoIds;
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && v !== '');
}

function EventCard({
  event,
  showLatestBadge,
  markdownComponents,
  onOpenPhoto,
  onOpenQcResult,
}: {
  event: SerialEventDto;
  showLatestBadge: boolean;
  markdownComponents: Components | undefined;
  onOpenPhoto: (group: PhotoGroup) => void;
  onOpenQcResult: ((resultId: string) => void) | undefined;
}) {
  const hasProof = event.proofPhotos.length > 0;
  const proofProblems = event.proofPhotos.filter((photo) => photo.state === 'failed').length;
  const stickers = recordedStickers(event);
  const location = recordedLocation(event);
  const details = eventDetails(event);
  const photos = eventPhotoIds(event);
  return (
    <li className="relative rounded-lg border bg-card p-4" data-seq={event.seq}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-sm font-semibold">
            {eventTitle(event)}
            {location ? (
              <span className="font-normal text-muted-foreground"> di {location}</span>
            ) : null}
            {showLatestBadge ? (
              <Badge variant="solid" color="primary" className="ml-2 align-middle">
                Terbaru
              </Badge>
            ) : null}
          </p>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{event.actorName}</span>
            <Badge variant="outline" color="primary">
              {TEAM_LABEL[event.actorTeam]}
            </Badge>
            {hasProof ? <ProofBadge /> : null}
            <ProofProblemBadge count={proofProblems} />
          </p>
        </div>
        <div className="flex items-start gap-2">
          <div className="text-right">
            <p className="text-base font-semibold tabular-nums">{formatDay(event.occurredOn)}</p>
            {event.createdAt !== '' ? (
              <p className="text-xs text-muted-foreground">
                dicatat {formatStamp(event.createdAt)}
              </p>
            ) : null}
          </div>
        </div>
      </div>
      {details.length > 0 ? (
        <ul aria-label="Rincian" className="mt-3 space-y-0.5 text-sm">
          {details.map((detail) => (
            <li key={detail}>{detail}</li>
          ))}
        </ul>
      ) : null}
      {event.message.trim() !== '' ? (
        <MarkdownView
          source={event.message}
          className="mt-3 text-sm"
          {...(markdownComponents ? { components: markdownComponents } : {})}
        />
      ) : null}
      {event.changes.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Perubahan">
          {event.changes.map((change) => (
            <li key={`${change.field}|${change.from}|${change.to}`}>
              <Badge variant="soft" color="secondary" className="h-auto whitespace-normal py-0.5">
                {`${FIELD_LABEL[change.field] ?? change.field}: ${show(shownChange(change.field, change.from))} → ${show(shownChange(change.field, change.to))}`}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {stickers.length > 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          Stiker ditempel dan stok dipotong: {stickers.join(', ')}
        </p>
      ) : null}
      {photos.length > 0 ? (
        <section className="mt-3 flex flex-wrap gap-1.5" aria-label="Foto lampiran kejadian">
          {photos.map((pid) => (
            <EventPhotoThumb
              key={pid}
              id={pid}
              onOpen={() => onOpenPhoto({ id: pid, ids: photos })}
            />
          ))}
        </section>
      ) : null}
      {event.qcResultId && onOpenQcResult ? (
        <div className="mt-3">
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="primary"
            onClick={() => onOpenQcResult(event.qcResultId as string)}
          >
            Lihat hasil
          </Button>
        </div>
      ) : null}
      {hasProof ? <ProofGallery photos={event.proofPhotos} /> : null}
    </li>
  );
}

/** Baris pelipat satu kelompok riwayat: panah + label, `aria-expanded` mengikuti keadaan. */
function GroupToggle({
  label,
  open,
  onToggle,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <li className="list-none">
      <Button
        type="button"
        variant="ghost"
        color="primary"
        size="sm"
        className="w-full justify-start gap-1.5 text-muted-foreground"
        aria-expanded={open}
        onClick={onToggle}
      >
        {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
        {label}
      </Button>
    </li>
  );
}

/** Opt-in: kejadian yang punya laporan diringkas menjadi SATU `CaseCard` per laporan (hanya tab Semua Riwayat Serial). */
export interface CaseGrouping {
  cases: readonly SerialCaseDto[];
  /** Status Serial sekarang (untuk kartu laporan yang masih terbuka). */
  serialStatus: SerialStatus;
  /** `counts.byCase` server: jumlah seluruh kejadian per laporan. */
  counts?: Readonly<Record<string, number>> | undefined;
}

/** Satu baris linimasa: kartu kejadian atau kartu laporan; `last` = kejadian terbarunya (menentukan urutan). */
interface Row {
  key: string;
  last: SerialEventDto;
  render: (latestBadge: boolean) => ReactNode;
}

type TimelineOrder = 'seq' | 'date';

/** `date` = urutan yang sama dengan `serials.history`: tanggal kejadian, lalu `seq`. */
function compareEvents(order: TimelineOrder, a: SerialEventDto, b: SerialEventDto): number {
  const byDate = order === 'date' ? a.occurredOn.localeCompare(b.occurredOn) : 0;
  return byDate || a.seq - b.seq;
}

/**
 * Daftar kartu riwayat serial, URUT LAMA DI ATAS. Detail Serial (`order="date"`) mengurutkan menurut tanggal kejadian lalu
 * `seq`, agar impor berkas lama tidak tampil sebagai "Terbaru"; halaman publik dan linimasa Laporan tetap `seq`. Bawaannya
 * (`foldPrevious`, halaman publik dan linimasa detail Laporan) riwayat lama dilipat bersama (keputusan pemilik 2026-11-15):
 * "Tampilkan riwayat sebelumnya" (semua riwayat lama, tertutup sejak awal) lalu judul "Riwayat saat ini" (riwayat terbaru,
 * selalu tampil dan tidak dapat dilipat). Dengan `foldPrevious={false}` (detail Serial, keputusan pemilik 2026-11-22) tidak
 * ada pelipat dan tanpa judul: SEMUA entri tampil terbuka dan `loadOlder` (mis. tombol "Muat yang lebih lama") berada di
 * ATAS daftar. Kartu selalu tampil lengkap. `markLatest` memberi badge "Terbaru" pada entri terbaru (paling bawah).
 * `caseGroups` (opt-in, hanya tab Semua di detail Serial) meringkas kejadian tiap laporan menjadi satu `CaseCard`
 * yang membuka detail laporan; tanpa itu (halaman publik, linimasa laporan) perilakunya tak berubah.
 */
export function Timeline({
  events,
  markLatest = false,
  markdownComponents,
  loadOlder,
  caseGroups,
  foldPrevious = true,
  order = 'seq',
  onOpenQcResult,
}: {
  events: readonly SerialEventDto[];
  markLatest?: boolean;
  /** Penimpa render Markdown (halaman publik: gambar lewat rute berkas bertoken). */
  markdownComponents?: Components;
  loadOlder?: ReactNode;
  caseGroups?: CaseGrouping;
  /** Bawaan true: riwayat lama dilipat dan ada judul "Riwayat saat ini". False: semua entri terbuka tanpa pelipat. */
  foldPrevious?: boolean;
  order?: TimelineOrder;
  /** Membuka hasil Form QC kejadian (`qcResultId`); tanpa ini tombol "Lihat hasil" tidak tampil (halaman publik, laporan). */
  onOpenQcResult?: (resultId: string) => void;
}) {
  const [previousOpen, setPreviousOpen] = useState(false);
  const [photoGroup, setPhotoGroup] = useState<PhotoGroup | null>(null);
  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">Belum ada riwayat.</p>;
  }
  const known = new Map((caseGroups?.cases ?? []).map((entry) => [entry.id, entry] as const));
  const inCase = new Map<string, SerialEventDto[]>();
  const rows: Row[] = [];
  for (const event of events) {
    const owner = event.caseId ? known.get(event.caseId) : undefined;
    if (owner) {
      inCase.set(owner.id, [...(inCase.get(owner.id) ?? []), event]);
      continue;
    }
    rows.push({
      key: event.id,
      last: event,
      render: (badge) => (
        <EventCard
          key={event.id}
          event={event}
          showLatestBadge={badge}
          markdownComponents={markdownComponents}
          onOpenPhoto={setPhotoGroup}
          onOpenQcResult={onOpenQcResult}
        />
      ),
    });
  }
  for (const [caseId, group] of inCase) {
    const caseInfo = known.get(caseId) as SerialCaseDto;
    rows.push({
      key: `case:${caseId}`,
      last: group.reduce((a, b) => (compareEvents(order, a, b) > 0 ? a : b)),
      render: (badge) => (
        <CaseCard
          key={`case:${caseId}`}
          caseInfo={caseInfo}
          events={group}
          serialStatus={(caseGroups as CaseGrouping).serialStatus}
          eventCount={caseGroups?.counts?.[caseId]}
          showLatestBadge={badge}
        />
      ),
    });
  }
  const ordered = [...rows].sort((a, b) => compareEvents(order, a.last, b.last));
  const current = ordered[ordered.length - 1] as Row;
  const lightbox = <PhotoLightbox group={photoGroup} onChange={setPhotoGroup} />;
  if (!foldPrevious) {
    return (
      <>
        <ol aria-label="Linimasa" className="space-y-3">
          {loadOlder ? <li className="list-none">{loadOlder}</li> : null}
          {ordered.map((row) => row.render(markLatest && row === current))}
        </ol>
        {lightbox}
      </>
    );
  }
  const previous = ordered.slice(0, -1);
  return (
    <>
      <ol aria-label="Linimasa" className="space-y-3">
        {previous.length > 0 || loadOlder ? (
          <>
            <GroupToggle
              label={
                previousOpen ? 'Sembunyikan riwayat sebelumnya' : 'Tampilkan riwayat sebelumnya'
              }
              open={previousOpen}
              onToggle={() => setPreviousOpen((value) => !value)}
            />
            {previousOpen ? (
              <>
                {loadOlder ? <li className="list-none">{loadOlder}</li> : null}
                {previous.map((row) => row.render(false))}
              </>
            ) : null}
          </>
        ) : null}
        <li className="list-none">
          <h3 className="px-2 py-1.5 text-sm font-medium text-muted-foreground">
            Riwayat saat ini
          </h3>
        </li>
        {current.render(markLatest)}
      </ol>
      {lightbox}
    </>
  );
}
