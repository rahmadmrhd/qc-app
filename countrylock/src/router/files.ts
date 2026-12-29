// Berkas router (`/temp`): catatan berkas terkelola di objek skrip `qc-files`, rencana sinkron, dan status gabungan.
// RouterOS tak dapat memberi hash berkas (spek induk §5.11), jadi berkas dianggap sama hanya bila catatan menyebut sha256
// yang sama DAN ukuran di daftar berkas router cocok.

import { markerState } from './marker';
import type { MarkerState, RouterFacts, RouterFilesFacts } from './types';

/** Nama objek skrip di router yang mencatat berkas `/temp` milik aplikasi. */
export const FILES_SCRIPT_NAME = 'qc-files';
/** Folder berkas router pada penamaan REST (`temp/...`); jalur SFTP-nya `/temp/...`. */
export const ROUTER_FILES_DIR = 'temp';
/** Akhiran berkas yang sedang dikirim; berakhiran ini = selalu milik aplikasi. */
export const ROUTER_PART_SUFFIX = '.qc-part';
/** Batas `source` objek skrip: 60.000 karakter terbukti utuh di RouterOS 7.22.2, 120.000 ditolak. */
export const FILES_RECORD_MAX = 60_000;

const HASH_PATTERN = /^[0-9a-f]{64}$/;
const PATH_MAX = 200;

/** Satu berkas router di bundel; `path` relatif terhadap `/temp`. */
export interface BundleRouterFile {
  path: string;
  sha256: string;
  size: number;
}

/** Jalur -> sha256 yang terakhir dikirim. Kosong = sedang ditimpa atau dihapus, isinya tak diketahui. */
export type RouterFilesRecord = ReadonlyMap<string, string>;

export interface RouterFilePlan {
  /** `replaces` = ukuran berkas yang akan ditimpa; `null` = belum ada di router. */
  send: { path: string; sha256: string; size: number; replaces: number | null }[];
  /** Berkas terkelola yang tak lagi ada di bundel dan masih ada di router, termasuk sisa unggahannya yang putus. */
  remove: string[];
  /** Tak ada yang perlu dikirim atau dihapus. */
  clean: boolean;
}

/** Alasan berhenti saat mengirim berkas; teksnya disusun UI. */
export type RouterFileSyncFailure =
  | 'drift'
  | 'local-file'
  | 'no-space'
  | 'too-many'
  | 'login'
  | 'unreachable'
  | 'record'
  | 'size-mismatch'
  /** Nama berkas dipakai folder di router, atau folder induknya dipakai berkas. */
  | 'path-taken'
  | 'transfer';

export type RouterFileSyncResult =
  | { ok: true; sent: number; removed: number }
  | {
      ok: false;
      sent: number;
      removed: number;
      reason: RouterFileSyncFailure;
      path: string | null;
    };

export interface RouterFileSyncProgress {
  path: string;
  index: number;
  total: number;
  sentBytes: number;
  size: number;
}

/** Jalur dari catatan router tak tepercaya: hanya jalur relatif biasa di dalam `/temp`. */
function isSafePath(path: string): boolean {
  if (path === '' || path.length > PATH_MAX || path.includes('\\')) return false;
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i);
    if (code < 32 || code === 127) return false;
  }
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/** Menguraikan catatan. Tak ada atau rusak = kosong, sehingga semua berkas dikirim ulang dan tak ada yang dihapus. */
export function parseFilesRecord(source: string | null): RouterFilesRecord {
  const out = new Map<string, string>();
  if (source === null) return out;
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    return out;
  }
  if (typeof data !== 'object' || data === null) return out;
  const { v, files } = data as Record<string, unknown>;
  if (v !== 1 || typeof files !== 'object' || files === null) return out;
  for (const [path, sha] of Object.entries(files)) {
    if (!isSafePath(path) || typeof sha !== 'string') continue;
    out.set(path, HASH_PATTERN.test(sha) ? sha : '');
  }
  return out;
}

/** Selalu ASCII (sisanya `\uXXXX`): panjangnya sama dengan jumlah byte, dan tak bergantung cara RouterOS menyimpan UTF-8. */
export function serializeFilesRecord(record: RouterFilesRecord): string {
  return JSON.stringify({ v: 1, files: Object.fromEntries(record) }).replace(
    /[\u0080-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

export function planRouterFiles(
  desired: readonly BundleRouterFile[],
  facts: RouterFilesFacts,
): RouterFilePlan {
  const record = parseFilesRecord(facts.record);
  const sizes = new Map(facts.listing.map((entry) => [entry.name, entry.size]));
  const onRouter = (path: string) => sizes.get(`${ROUTER_FILES_DIR}/${path}`);
  const send: RouterFilePlan['send'] = [];
  for (const file of desired) {
    const size = onRouter(file.path);
    if (record.get(file.path) === file.sha256 && size === file.size) continue;
    send.push({
      path: file.path,
      sha256: file.sha256,
      size: file.size,
      replaces: size ?? null,
    });
  }
  const wanted = new Set(desired.map((file) => file.path));
  const remove = [...record.keys()]
    .filter((path) => !wanted.has(path))
    .flatMap((path) => [path, `${path}${ROUTER_PART_SUFFIX}`])
    .filter((path, i, all) => all.indexOf(path) === i)
    .filter((path) => !wanted.has(path) && onRouter(path) !== undefined);
  return { send, remove, clean: send.length === 0 && remove.length === 0 };
}

/** Catatan selama berkas dikirim: yang akan ditimpa atau dihapus dikosongkan, supaya sinkron yang putus tak terbaca sah. */
export function pendingFilesRecord(
  record: RouterFilesRecord,
  plan: RouterFilePlan,
): RouterFilesRecord {
  const out = new Map(record);
  for (const file of plan.send) out.set(file.path, '');
  for (const path of plan.remove) out.set(path, '');
  return out;
}

/** Ruang tambahan terbesar selama sinkron (berkas sementara berdampingan dengan yang lama), sesudah penghapusan. */
export function peakExtraBytes(plan: RouterFilePlan): number {
  let used = 0;
  let peak = 0;
  for (const file of plan.send) {
    peak = Math.max(peak, used + file.size);
    used += file.size - (file.replaces ?? 0);
  }
  return peak;
}

/**
 * Status sinkron router: penanda konfigurasi DAN berkas `/temp`. Penanda cocok tetapi berkasnya berbeda = `out-of-sync`,
 * jadi gerbang inject yang membaca `MarkerState` ikut menahannya.
 */
export function routerSyncState(
  facts: Pick<RouterFacts, 'marker' | 'files'>,
  bundle: { routerHash: string; files: readonly BundleRouterFile[] },
): MarkerState {
  const marker = markerState(facts.marker, bundle.routerHash);
  if (marker !== 'in-sync') return marker;
  if (facts.files === null) return 'unreadable';
  return planRouterFiles(bundle.files, facts.files).clean ? 'in-sync' : 'out-of-sync';
}
