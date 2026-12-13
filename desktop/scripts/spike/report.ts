// Laporan spike: langkah per tahap, temuan per butir [Spike], dan penulisan berkas hasil. Semua isi disamarkan
// (redact.ts) SEBELUM masuk laporan maupun berkas mentah. Laporan ditulis ulang setelah tiap tahap dan di
// `finally`, supaya hasil tahap yang sudah selesai tetap ada walau tahap berikutnya macet.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StageId } from './args';
import { type RedactOptions, redactText, redactValue, shrinkSample } from './redact';

export const SCRIPT_VERSION = '1.0.0';

/** Batas ukuran satu berkas `mentah/*.json`; respons tak lazim besar dipotong, bukan ditulis utuh. */
const MAX_RAW_FILE_BYTES = 2_000_000;

export type Verdict = 'terbukti' | 'gagal' | 'tak terukur';

/** Escape isi sel tabel Markdown: backslash lebih dulu (agar `\|` asal tak lolos sebagai pipa tak ter-escape),
 * lalu pipa, lalu baris baru jadi spasi. */
function escapeMdCell(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

export interface Finding {
  id: string;
  verdict: Verdict;
  detail: string;
}

export interface FindingDef {
  id: string;
  title: string;
  stages: string;
}

/** Butir [Spike] spek bundel (§5.5-5.8, §7 butir 4, §8). Yang tak diisi tahapnya = "tak terukur". */
export const FINDING_DEFS: readonly FindingDef[] = [
  { id: 'versi', title: 'Versi RouterOS dan board (harus v7)', stages: 'A' },
  { id: 'device-mode', title: 'Device-mode (fetch, ssh-exec, dan lainnya)', stages: 'A' },
  { id: 'rest-baca', title: 'REST: baca semua sumber daya §5.6', stages: 'A' },
  { id: 'host-key', title: 'Host key SSH (ssh-rsa)', stages: 'A' },
  { id: 'mndp', title: 'MNDP: paket terlihat dan terurai', stages: 'A' },
  { id: 'port-komputer', title: 'Deteksi port komputer lewat tabel host bridge', stages: 'A' },
  { id: 'ip-neighbor', title: '/ip/neighbor: isi dan kolom', stages: 'A' },
  { id: 'path-temp', title: 'Jalur /temp dan awalan flash/ di daftar berkas', stages: 'A, C' },
  { id: 'rest-crud', title: 'REST CRUD (§5.6): bridge, address, pool, nat, script', stages: 'B' },
  {
    id: 'penanda-skrip',
    title: 'Penanda keadaan berupa objek skrip dapat ditulis dan dibaca',
    stages: 'B',
  },
  { id: 'galat-rest', title: 'Bentuk galat REST (duplikat, field salah, id tak ada)', stages: 'B' },
  {
    id: 'rest-berkas-kecil',
    title: 'REST dapat menulis berkas kecil (PUT /file contents)',
    stages: 'B',
  },
  { id: 'ekspor-cadangan', title: 'Ekspor konfigurasi lewat SSH exec dan unduh SFTP', stages: 'B' },
  {
    id: 'sftp-temp',
    title: 'SFTP ke /temp: mkdir bertingkat, unggah, ganti nama, timpa',
    stages: 'C',
  },
  {
    id: 'sftp-besar',
    title: 'Unggah berkas besar lewat SFTP (kecepatan, ukuran cocok)',
    stages: 'C',
  },
  { id: 'verifikasi-hash', title: 'Cara memverifikasi isi/hash berkas di router', stages: 'C' },
  {
    id: 'setup-awal',
    title: 'Urutan setup awal dari pabrik tanpa memutus akses',
    stages: 'D (belum dibuat)',
  },
  {
    id: 'persistensi-temp',
    title: 'Persistensi /temp setelah reboot',
    stages: 'tidak diuji (reboot dilarang)',
  },
];

export interface StepOutcome {
  ok: boolean;
  status?: number;
  note?: string;
  sample?: unknown;
}

export interface StepRecord {
  stage: StageId;
  name: string;
  ok: boolean;
  status?: number;
  ms: number;
  note?: string;
  sample?: unknown;
}

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

export interface ReportInit {
  runId: string;
  startedAt: string;
  args: Record<string, unknown>;
  outDir: string | undefined;
  redact: RedactOptions;
  /** Dipanggil setelah tiap langkah selesai (untuk log layar). */
  onStep?: (record: StepRecord) => void;
  /** Bila true, langkah baru tidak dijalankan (sinyal keluar sedang membersihkan). */
  isAborted?: () => boolean;
}

export class Report {
  readonly steps: StepRecord[] = [];
  readonly findings = new Map<string, Finding>();
  readonly facts: Partial<Record<StageId, Record<string, unknown>>> = {};
  readonly stagesRun: StageId[] = [];
  readonly notes: string[] = [];
  private rawCounter = 0;

  constructor(private readonly init: ReportInit) {}

  get runId(): string {
    return this.init.runId;
  }

  get outDir(): string | undefined {
    return this.init.outDir;
  }

  clean(text: string): string {
    return redactText(text, this.init.redact);
  }

  setFact(stage: StageId, key: string, value: unknown): void {
    const bucket = this.facts[stage] ?? {};
    bucket[key] = value;
    this.facts[stage] = bucket;
  }

  setFinding(id: string, verdict: Verdict, detail: string): void {
    this.findings.set(id, { id, verdict, detail: this.clean(detail) });
  }

  note(text: string): void {
    this.notes.push(this.clean(text));
  }

  /** Menjalankan satu langkah: waktu dicatat, pengecualian menjadi langkah gagal (tidak menghentikan tahap). */
  async step(stage: StageId, name: string, fn: () => Promise<StepOutcome>): Promise<StepOutcome> {
    const t0 = performance.now();
    let outcome: StepOutcome;
    try {
      outcome = this.init.isAborted?.()
        ? { ok: false, note: 'dilewati: skrip sedang dihentikan' }
        : await fn();
    } catch (error) {
      outcome = { ok: false, note: error instanceof Error ? error.message : String(error) };
    }
    const record: StepRecord = {
      stage,
      name,
      ok: outcome.ok,
      status: outcome.status,
      ms: Math.round(performance.now() - t0),
      note: outcome.note === undefined ? undefined : this.clean(outcome.note),
      sample:
        outcome.sample === undefined
          ? undefined
          : shrinkSample(redactValue(outcome.sample, this.init.redact)),
    };
    this.steps.push(record);
    this.init.onStep?.(record);
    return outcome;
  }

  /** Respons mentah (sudah disamarkan) per endpoint; tanpa folder keluaran = tidak menulis. */
  saveRaw(stage: StageId, name: string, data: unknown): void {
    if (!this.init.outDir) return;
    const dir = join(this.init.outDir, 'mentah');
    mkdirSync(dir, { recursive: true });
    this.rawCounter += 1;
    const file = `${stage}-${String(this.rawCounter).padStart(3, '0')}-${slug(name)}.json`;
    let text = `${JSON.stringify(redactValue(data, { ...this.init.redact, maxString: 20_000 }), null, 2)}\n`;
    if (Buffer.byteLength(text, 'utf8') > MAX_RAW_FILE_BYTES) {
      text = `"(dipotong: lebih dari ${MAX_RAW_FILE_BYTES} byte)"\n`;
    }
    writeFileSync(join(dir, file), text);
  }

  toJson(): Record<string, unknown> {
    const defs = FINDING_DEFS.map((def) => {
      const found = this.findings.get(def.id);
      return {
        id: def.id,
        judul: def.title,
        verdict: found?.verdict ?? 'tak terukur',
        detail:
          found?.detail ?? `tahap ${def.stages} tidak dijalankan atau tidak menghasilkan data`,
      };
    });
    return {
      versiSkrip: SCRIPT_VERSION,
      runId: this.init.runId,
      mulai: this.init.startedAt,
      argumen: redactValue(this.init.args, this.init.redact),
      tahapDijalankan: this.stagesRun,
      temuan: defs,
      catatan: this.notes,
      fakta: redactValue(this.facts, this.init.redact),
      langkah: this.steps,
    };
  }

  toMarkdown(): string {
    const lines: string[] = [];
    lines.push(`# Laporan spike router jump (fase 4)`);
    lines.push('');
    lines.push(
      `- Skrip: versi ${SCRIPT_VERSION}, run id \`${this.init.runId}\`, mulai ${this.init.startedAt}`,
    );
    lines.push(`- Tahap dijalankan: ${this.stagesRun.join(', ') || '(belum ada)'}`);
    lines.push('');
    lines.push('## Temuan per butir [Spike]');
    lines.push('');
    lines.push('| Butir | Hasil | Bukti |');
    lines.push('|---|---|---|');
    for (const def of FINDING_DEFS) {
      const found = this.findings.get(def.id);
      const verdict = found?.verdict ?? 'tak terukur';
      const detail = escapeMdCell(found?.detail ?? `tahap ${def.stages} tidak dijalankan`);
      lines.push(`| ${def.title} | ${verdict} | ${detail} |`);
    }
    if (this.notes.length > 0) {
      lines.push('');
      lines.push('## Catatan');
      lines.push('');
      for (const n of this.notes) lines.push(`- ${n}`);
    }
    for (const stage of ['A', 'B', 'C'] as const) {
      const steps = this.steps.filter((s) => s.stage === stage);
      if (steps.length === 0 && !this.facts[stage]) continue;
      lines.push('');
      lines.push(`## Tahap ${stage}`);
      lines.push('');
      lines.push('| Langkah | OK | HTTP | ms | Catatan |');
      lines.push('|---|---|---|---|---|');
      for (const s of steps) {
        const note = escapeMdCell(s.note ?? '');
        lines.push(
          `| ${s.name} | ${s.ok ? 'ya' : 'TIDAK'} | ${s.status ?? ''} | ${s.ms} | ${note} |`,
        );
      }
      const facts = this.facts[stage];
      if (facts) {
        lines.push('');
        lines.push('Fakta:');
        lines.push('');
        lines.push('```json');
        lines.push(JSON.stringify(redactValue(facts, this.init.redact), null, 2));
        lines.push('```');
      }
    }
    lines.push('');
    return lines.join('\n');
  }

  save(): void {
    const dir = this.init.outDir;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'laporan.json'), `${JSON.stringify(this.toJson(), null, 2)}\n`);
    writeFileSync(join(dir, 'laporan.md'), this.toMarkdown());
  }
}
