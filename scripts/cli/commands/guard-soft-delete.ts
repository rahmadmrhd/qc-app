// biome-ignore-all lint/suspicious/noTemplateCurlyInString: teks petunjuk memuat `${liveWhere('x')}` sebagai teks biasa
// `bun run qc guard:soft-delete`: merawat penjaga soft delete (`server/src/core/soft-delete-guard.test.ts`). Pemindai dan
// penilaiannya SAMA dengan tes itu (`server/src/core/soft-delete-scan.ts`); perintah ini hanya membuatnya mudah dibaca dan
// menyunting `server/src/core/soft-delete-pending.ts` tanpa menyalin kunci manual. Rincian aturan: docs/dev/guards.md#soft-delete.
import { join } from 'node:path';
import {
  analyzeRegistry,
  fingerprint,
  parseRefKey,
  type RegistryAnalysis,
  type StaleEntry,
  scanDetails,
} from '../../../server/src/core/soft-delete-scan';
import { DRY_RUN_OPTION } from '../lib/args';
import {
  excerpt,
  findRef,
  fixLines,
  GUARD_DOC,
  literalsAt,
  loadWorkspace,
  parseTarget,
  REASON_EXAMPLE,
  REGISTRY_REL,
  reasonProblem,
  reasonText,
  refLabel,
  registeredAs,
  similarFiles,
  type Workspace,
} from '../lib/soft-delete';
import {
  applyEdits,
  type Edit,
  parseRegistryText,
  planExemptAddition,
  planKeyReplace,
  planRemoval,
  type RegistryTarget,
  registryData,
} from '../lib/soft-delete-registry';
import { CliError, type Command, type Context, UsageError } from '../lib/types';

const entryId = (entry: { file: string; key: string }): string => `${entry.file}#${entry.key}`;
const sourceLabel = (source: 'pending' | 'exempt'): string =>
  source === 'pending' ? 'PENDING' : 'EXEMPT';
const targetOf = (entry: StaleEntry): RegistryTarget => ({
  source: entry.source,
  file: entry.file,
  key: entry.key,
});

const STALE_TEXT: Record<StaleEntry['kind'], string> = {
  shifted: 'nomor bergeser (sidik sama)',
  edited: 'isi kueri kemungkinan berubah (sidik berbeda)',
  ambiguous: 'sidik sama tetapi jumlah entri dan kueri tak sama, pasangannya tak dapat ditentukan',
  moved: 'berkas hilang, kueri yang sama ada di berkas lain',
  'now-filtered': 'kueri kini sudah tersaring',
  gone: 'kueri sudah tidak ada',
  'file-missing': 'berkasnya tidak ada lagi',
};

function summaryLine(ws: Workspace): string {
  const exempt = Object.keys(ws.data.exempt).length;
  const pending = Object.values(ws.data.pending).reduce((sum, keys) => sum + keys.length, 0);
  return `Dipindai ${ws.details.size} berkas: ${ws.refCount} rujukan ke tabel soft delete, ${ws.badCount} tanpa penyaring (daftar: ${exempt} EXEMPT, ${pending} PENDING).`;
}

function printViolations(ctx: Context, ws: Workspace, analysis: RegistryAnalysis): void {
  const shiftedFrom = new Map(
    analysis.stale
      .filter((entry) => entry.kind === 'shifted' && entry.to !== undefined)
      .map((entry) => [`${entry.file}#${entry.to}`, entry.key] as const),
  );
  ctx.out.line(
    `Pelanggaran baru (${analysis.violations.length}): tanpa penyaring dan belum terdaftar`,
  );
  for (const { file, ref } of analysis.violations) {
    const found = findRef(ws, file, ref.key);
    if (!found) continue;
    ctx.out.line(`  ${file}:${ref.line}  FROM ${refLabel(found.ref)}`);
    ctx.out.line(`      alasan : ${reasonText(found.ref, found.literal)}`);
    ctx.out.line(`      kueri  : ${excerpt(found.literal.raw)}`);
    ctx.out.line(`      kunci  : ${ref.key}`);
    const oldKey = shiftedFrom.get(`${file}#${ref.key}`);
    if (oldKey)
      ctx.out.line(
        `      catatan: entri lama "${oldKey}" kemungkinan bergeser ke sini (sidik sama)`,
      );
    for (const fix of fixLines(found.ref, found.literal)) ctx.out.line(`      perbaiki: ${fix}`);
    ctx.out.line(
      `      atau   : bun run qc guard:soft-delete --add ${file}:${ref.line} --reason "..."`,
    );
  }
}

function printStale(ctx: Context, analysis: RegistryAnalysis): void {
  ctx.out.line(
    `Entri basi (${analysis.stale.length}): tak cocok lagi dengan kueri tak tersaring mana pun`,
  );
  for (const entry of analysis.stale) {
    ctx.out.line(`  [${sourceLabel(entry.source)}] ${entryId(entry)}`);
    ctx.out.line(`      ${STALE_TEXT[entry.kind]}`);
    if (entry.kind === 'shifted')
      ctx.out.line(`      kunci baru: ${entry.to}  -> bun run qc guard:soft-delete --update`);
    else if (entry.kind === 'edited' || entry.kind === 'ambiguous') {
      ctx.out.line(`      kandidat  : ${entry.candidates.join(', ')}`);
      ctx.out.line(
        `      tinjau ulang alasannya, lalu: bun run qc guard:soft-delete --update --accept "${entryId(entry)}"`,
      );
    } else if (entry.kind === 'moved') {
      ctx.out.line(
        `      ditemukan di: ${entry.candidates.join(', ')} (daftarkan di berkas baru dengan --add, lalu --prune)`,
      );
    } else ctx.out.line('      aman dibuang: bun run qc guard:soft-delete --prune');
  }
}

function runCheck(ctx: Context, ws: Workspace): number {
  const { analysis } = ws;
  ctx.out.dim(summaryLine(ws));
  const problems = analysis.violations.length + analysis.stale.length + analysis.problems.length;
  if (problems === 0) {
    ctx.out.success(
      'Penjaga soft delete lolos: semua rujukan tersaring atau terdaftar, tak ada entri basi.',
    );
    return 0;
  }
  if (analysis.violations.length > 0) printViolations(ctx, ws, analysis);
  if (analysis.stale.length > 0) {
    if (analysis.violations.length > 0) ctx.out.line();
    printStale(ctx, analysis);
  }
  if (analysis.problems.length > 0) {
    ctx.out.line();
    ctx.out.line(`Daftar bermasalah (${analysis.problems.length}):`);
    for (const problem of analysis.problems) ctx.out.line(`  ${problem}`);
  }
  ctx.out.line();
  ctx.out.line(`Rincian: ${GUARD_DOC}`);
  return 1;
}

function runExplain(ctx: Context, ws: Workspace, raw: string): number {
  const { file, line } = parseTarget(raw);
  if (!ws.details.has(file)) {
    const similar = similarFiles(ws, file);
    throw new CliError(`Berkas "${file}" tidak dipindai.`, [
      'Hanya server/src dan server/scripts yang dipindai (bukan *.test.ts dan bukan test-support).',
      ...(similar.length > 0 ? [`Maksudmu: ${similar.join(', ')}?`] : []),
    ]);
  }
  const literals = literalsAt(ws, file, line);
  if (literals.length === 0) {
    const lines = (ws.scanned.get(file) ?? []).map((ref) => ref.line);
    throw new CliError(
      line === null
        ? `Semua rujukan tabel soft delete di ${file} sudah tersaring.`
        : `Tak ada rujukan tabel soft delete di baris ${line} ${file}.`,
      lines.length > 0 ? [`Baris yang punya rujukan: ${[...new Set(lines)].join(', ')}`] : [],
    );
  }
  for (const literal of literals) {
    ctx.out.heading(`${file}:${literal.line}`);
    ctx.out.line(`  kueri : ${excerpt(literal.raw, 300)}`);
    ctx.out.line(
      `  alias yang tersaring di literal ini: ${literal.qualified.length > 0 ? literal.qualified.join(', ') : '(tidak ada)'}${literal.bare ? ' + penyaring tanpa kualifikasi' : ''}`,
    );
    for (const ref of literal.refs) {
      ctx.out.line(
        `  - ${ref.joinKind === 'left' ? 'LEFT JOIN' : ref.joinKind === 'join' ? 'JOIN' : 'FROM'} ${refLabel(ref)} [baris ${ref.line}]: ${ref.ok ? 'TERSARING' : 'TIDAK TERSARING'}`,
      );
      ctx.out.line(`      alasan : ${reasonText(ref, literal)}`);
      if (ref.ok) continue;
      const registered = registeredAs(ws, file, ref.key);
      if (registered?.source === 'exempt') {
        ctx.out.line(`      status : terdaftar di EXEMPT: ${registered.reason}`);
      } else if (registered?.source === 'pending') {
        ctx.out.line('      status : terdaftar di PENDING (utang: kueri ini harus disaring)');
      } else {
        ctx.out.line(`      status : BELUM terdaftar (kunci ${ref.key})`);
        for (const fix of fixLines(ref, literal)) ctx.out.line(`      perbaiki: ${fix}`);
        ctx.out.line(
          `      atau   : bun run qc guard:soft-delete --add ${file}:${ref.line} --reason "..."`,
        );
      }
    }
  }
  return 0;
}

/** Menulis perubahan teks daftar: sunting, uji ulang bentuknya, tulis, format Biome, baca ulang. */
async function commit(
  ctx: Context,
  ws: Workspace,
  edits: readonly Edit[],
  dryRun: boolean,
): Promise<RegistryAnalysis> {
  const next = applyEdits(ws.registryText, edits);
  const data = registryData(parseRegistryText(next));
  const analysis = analyzeRegistry(ws.scanned, data);
  if (dryRun) {
    ctx.out.dim('--dry-run: berkas tidak ditulis.');
    return analysis;
  }
  const path = join(ctx.root, REGISTRY_REL);
  ctx.fs.writeFile(path, next);
  const format = await ctx.exec.run(['bun', 'x', 'biome', 'format', '--write', REGISTRY_REL], {
    cwd: ctx.root,
  });
  if (format.code !== 0) {
    throw new CliError(
      `${REGISTRY_REL} sudah ditulis tetapi Biome gagal memformatnya.`,
      [
        `Jalankan: bunx biome format --write ${REGISTRY_REL}`,
        format.stderr.trim() || format.stdout.trim(),
      ].filter((line) => line !== ''),
    );
  }
  const written = registryData(parseRegistryText(ctx.fs.readFile(path)));
  if (JSON.stringify(written) !== JSON.stringify(data)) {
    throw new CliError(`${REGISTRY_REL} berubah isinya setelah diformat Biome (tidak terduga).`, [
      'Periksa dengan git diff; kembalikan dengan git checkout bila perlu.',
    ]);
  }
  ctx.out.dim(`${REGISTRY_REL} ditulis dan diformat.`);
  return analysis;
}

function printAfter(ctx: Context, analysis: RegistryAnalysis): void {
  const left = analysis.violations.length + analysis.stale.length;
  if (left === 0) ctx.out.success('Sesudah perubahan: tak ada pelanggaran dan tak ada entri basi.');
  else {
    ctx.out.warn(
      `Sesudah perubahan masih ada ${analysis.violations.length} pelanggaran dan ${analysis.stale.length} entri basi; lihat: bun run qc guard:soft-delete --check`,
    );
  }
}

async function runPrune(ctx: Context, ws: Workspace, dryRun: boolean): Promise<number> {
  const safe = ws.analysis.stale.filter((entry) => entry.safeToPrune);
  const kept = ws.analysis.stale.filter((entry) => !entry.safeToPrune);
  if (safe.length === 0) {
    ctx.out.line('Tidak ada entri basi yang aman dibuang.');
  } else {
    ctx.out.step(
      `${dryRun ? 'Akan membuang' : 'Membuang'} ${safe.length} entri basi yang aman (kueri sudah tersaring atau hilang):`,
    );
    for (const entry of safe) {
      ctx.out.line(`  [${sourceLabel(entry.source)}] ${entryId(entry)}: ${STALE_TEXT[entry.kind]}`);
    }
    const analysis = await commit(
      ctx,
      ws,
      planRemoval(ws.registryText, ws.parsed, safe.map(targetOf)),
      dryRun,
    );
    printAfter(ctx, analysis);
  }
  if (kept.length > 0) {
    ctx.out.line();
    ctx.out.warn(
      `${kept.length} entri basi TIDAK dibuang (butuh keputusan; kueri penggantinya masih ada):`,
    );
    for (const entry of kept) {
      ctx.out.line(`  [${sourceLabel(entry.source)}] ${entryId(entry)}: ${STALE_TEXT[entry.kind]}`);
    }
    ctx.out.line(
      'Tangani dengan: bun run qc guard:soft-delete --update (geser nomor) atau --update --accept <kunci>.',
    );
  }
  return 0;
}

/** Literal lama dari commit terakhir (HEAD), dicari lewat sidiknya. */
async function oldLiteral(ctx: Context, file: string, print: string): Promise<string | null> {
  const shown = await ctx.exec.run(['git', 'show', `HEAD:${file}`], { cwd: ctx.root });
  if (shown.code !== 0 || shown.notFound) return null;
  for (const literal of scanDetails(shown.stdout)) {
    if (fingerprint(literal.raw) === print) return excerpt(literal.raw, 300);
  }
  return null;
}

interface Accept {
  id: string;
  newKey: string | null;
}

function parseAccepts(values: readonly string[]): Accept[] {
  return values.map((value) => {
    const eq = value.indexOf('=');
    const id = (eq === -1 ? value : value.slice(0, eq)).trim().replaceAll('\\', '/');
    const newKey = eq === -1 ? null : value.slice(eq + 1).trim();
    if (newKey !== null && parseRefKey(newKey) === null) {
      throw new UsageError(`--accept ${value}: kunci baru harus berbentuk tabel@n#sidik`);
    }
    return { id, newKey };
  });
}

async function runUpdate(
  ctx: Context,
  ws: Workspace,
  acceptValues: readonly string[],
  dryRun: boolean,
): Promise<number> {
  const accepts = parseAccepts(acceptValues);
  const stale = ws.analysis.stale;
  const plan = new Map<StaleEntry, string>();

  for (const entry of stale) if (entry.kind === 'shifted' && entry.to) plan.set(entry, entry.to);

  for (const accept of accepts) {
    const entry = stale.find((candidate) => entryId(candidate) === accept.id);
    if (!entry) {
      throw new CliError(`--accept ${accept.id}: tidak ada entri basi dengan kunci itu.`, [
        'Lihat kunci yang benar dengan: bun run qc guard:soft-delete --check',
      ]);
    }
    if (entry.kind === 'shifted') continue;
    if (entry.kind !== 'edited' && entry.kind !== 'ambiguous') {
      throw new CliError(
        `--accept ${accept.id}: entri ini "${STALE_TEXT[entry.kind]}", bukan kueri yang diedit.`,
        [
          entry.safeToPrune
            ? 'Buang dengan: bun run qc guard:soft-delete --prune'
            : 'Tangani manual.',
        ],
      );
    }
    const target =
      accept.newKey ?? (entry.candidates.length === 1 ? (entry.candidates[0] as string) : null);
    if (target === null) {
      throw new CliError(
        `--accept ${accept.id}: ada ${entry.candidates.length} kandidat pengganti, tentukan satu.`,
        [
          `Kandidat: ${entry.candidates.join(', ')}`,
          `Pakai: --accept "${accept.id}=<kunci kandidat>"`,
        ],
      );
    }
    if (!entry.candidates.includes(target)) {
      throw new CliError(`--accept ${accept.id}: ${target} bukan kandidat pengganti entri ini.`, [
        `Kandidat: ${entry.candidates.join(', ')}`,
      ]);
    }
    plan.set(entry, target);
  }

  const targets = new Map<string, StaleEntry>();
  for (const [entry, newKey] of plan) {
    const id = `${entry.file}#${newKey}`;
    const other = targets.get(id);
    if (other) {
      throw new CliError(
        `Dua entri (${entryId(other)} dan ${entryId(entry)}) menunjuk kunci baru yang sama: ${id}.`,
      );
    }
    targets.set(id, entry);
  }

  if (plan.size > 0) {
    ctx.out.step(
      `${dryRun ? 'Akan menggeser' : 'Menggeser'} ${plan.size} kunci (alasan dan statusnya dipertahankan):`,
    );
    for (const [entry, newKey] of plan) {
      ctx.out.line(`  [${sourceLabel(entry.source)}] ${entry.file}: ${entry.key} -> ${newKey}`);
    }
    const edits = [...plan].map(([entry, newKey]) =>
      planKeyReplace(ws.parsed, targetOf(entry), newKey),
    );
    printAfter(ctx, await commit(ctx, ws, edits, dryRun));
  } else {
    ctx.out.line('Tidak ada kunci yang bisa digeser otomatis.');
  }

  const waiting = stale.filter((entry) => !plan.has(entry) && entry.kind !== 'shifted');
  const review = waiting.filter((entry) => entry.kind === 'edited' || entry.kind === 'ambiguous');
  if (review.length > 0) {
    ctx.out.line();
    ctx.out.warn(
      `${review.length} entri berubah isi kuerinya (sidik berbeda): TIDAK diterima otomatis. Tinjau apakah alasan lamanya masih berlaku untuk kueri baru:`,
    );
    for (const entry of review) {
      const parts = parseRefKey(entry.key);
      const before = parts ? await oldLiteral(ctx, entry.file, parts.print) : null;
      ctx.out.line(`  [${sourceLabel(entry.source)}] ${entryId(entry)}`);
      ctx.out.line(
        `      lama   : ${before ?? '(tidak tersedia: berkas belum ada di commit HEAD, atau git tidak tersedia)'}`,
      );
      for (const candidate of entry.candidates) {
        const found = findRef(ws, entry.file, candidate);
        ctx.out.line(
          `      baru   : ${found ? excerpt(found.literal.raw, 300) : candidate} (${candidate})`,
        );
      }
      const accept =
        entry.candidates.length === 1 ? entryId(entry) : `${entryId(entry)}=<kunci kandidat>`;
      ctx.out.line(`      terapkan: bun run qc guard:soft-delete --update --accept "${accept}"`);
    }
  }
  const others = waiting.filter((entry) => entry.kind === 'moved');
  if (others.length > 0) {
    ctx.out.line();
    ctx.out.warn(
      `${others.length} entri milik berkas yang hilang/pindah; --update tidak memindahkan antar berkas:`,
    );
    for (const entry of others) {
      ctx.out.line(`  ${entryId(entry)} -> ada di ${entry.candidates.join(', ')}`);
    }
  }
  return 0;
}

async function runAdd(
  ctx: Context,
  ws: Workspace,
  raw: string,
  reason: string | undefined,
  table: string | undefined,
  dryRun: boolean,
): Promise<number> {
  const { file, line } = parseTarget(raw);
  if (line === null)
    throw new UsageError('--add butuh berkas:baris (mis. server/src/modules/item/repo.ts:123)');
  if (reason === undefined) {
    throw new UsageError(
      `--add butuh --reason "<alasan spesifik kueri ini>". Contoh alasan: ${REASON_EXAMPLE}`,
    );
  }
  const problem = reasonProblem(reason);
  if (problem !== null) {
    throw new CliError(`Alasan ditolak: ${problem}.`, [
      'Tulis mengapa KUERI INI sah tanpa penyaring (bukan teks umum yang disalin).',
      `Contoh: ${REASON_EXAMPLE}`,
    ]);
  }
  if (!ws.details.has(file)) {
    const similar = similarFiles(ws, file);
    throw new CliError(`Berkas "${file}" tidak dipindai.`, [
      ...(similar.length > 0 ? [`Maksudmu: ${similar.join(', ')}?`] : []),
    ]);
  }
  const literals = literalsAt(ws, file, line);
  const refs = literals.flatMap((literal) => literal.refs.map((ref) => ({ literal, ref })));
  if (refs.length === 0) {
    const lines = ws.analysis.violations.filter((v) => v.file === file).map((v) => v.ref.line);
    throw new CliError(`Tak ada rujukan tabel soft delete di baris ${line} ${file}.`, [
      lines.length > 0
        ? `Pelanggaran belum terdaftar di berkas ini ada di baris: ${[...new Set(lines)].join(', ')}`
        : 'Berkas ini tidak punya pelanggaran yang belum terdaftar.',
    ]);
  }
  const wanted = table === undefined ? refs : refs.filter(({ ref }) => ref.table === table);
  if (wanted.length === 0) {
    throw new CliError(`Tak ada rujukan ke tabel "${table}" di baris ${line}.`, [
      `Tabel di baris itu: ${[...new Set(refs.map(({ ref }) => ref.table))].join(', ')}`,
    ]);
  }
  const open = wanted.filter(({ ref }) => !ref.ok && registeredAs(ws, file, ref.key) === null);
  if (open.length === 0) {
    const lines = wanted.map(({ ref }) => {
      const registered = registeredAs(ws, file, ref.key);
      return `  ${refLabel(ref)}: ${ref.ok ? 'sudah tersaring (tak perlu pengecualian)' : registered?.source === 'pending' ? 'sudah di PENDING (utang; memindahkannya ke EXEMPT adalah keputusan pemilik, ubah manual)' : 'sudah terdaftar di EXEMPT'}`;
    });
    throw new CliError('Tidak ada rujukan yang perlu didaftarkan di baris itu.', lines);
  }
  const tables = new Set(open.map(({ ref }) => ref.table));
  if (table === undefined && tables.size > 1) {
    throw new CliError(
      `Baris ${line} memuat rujukan ke beberapa tabel; pilih satu dengan --table <tabel>.`,
      [
        ...open.map(({ ref }) => `  ${refLabel(ref)} [baris ${ref.line}] kunci ${ref.key}`),
        'Alasan harus spesifik per kueri/tabel, jadi daftarkan satu per satu.',
      ],
    );
  }

  ctx.out.step(`${dryRun ? 'Akan menambah' : 'Menambah'} ${open.length} entri EXEMPT:`);
  const edits: Edit[] = [];
  for (const { ref } of open) {
    ctx.out.line(`  ${file}#${ref.key} (${refLabel(ref)})`);
    edits.push(planExemptAddition(ws.registryText, ws.parsed, `${file}#${ref.key}`, reason.trim()));
  }
  ctx.out.line(`  alasan: ${reason.trim()}`);
  // Beberapa sisipan di titik yang sama: gabungkan agar tidak saling tumpang tindih.
  const merged: Edit = {
    start: (edits[0] as Edit).start,
    end: (edits[0] as Edit).end,
    text: edits.map((edit) => edit.text).join(''),
  };
  printAfter(ctx, await commit(ctx, ws, [merged], dryRun));
  return 0;
}

const command: Command = {
  name: 'guard:soft-delete',
  summary:
    'Penjaga soft delete: periksa, jelaskan, dan rawat daftar pengecualian (soft-delete-pending.ts).',
  usage:
    'bun run qc guard:soft-delete [--check | --explain <berkas[:baris]> | --prune | --update [--accept <kunci>]... | --add <berkas:baris> --reason "<alasan>" [--table <tabel>]] [--dry-run]',
  options: [
    {
      name: 'check',
      type: 'boolean',
      description:
        'Periksa (bawaan): daftar pelanggaran baru dan entri basi beserta cara memperbaikinya. Kode keluar 1 bila ada masalah.',
    },
    {
      name: 'explain',
      type: 'string',
      valueName: 'berkas[:baris]',
      description:
        'Jelaskan alias mana yang tersaring, mengapa kemunculan dianggap tidak tersaring, dan tampilkan cuplikan perbaikan.',
    },
    {
      name: 'prune',
      type: 'boolean',
      description: 'Buang entri basi yang AMAN (kueri sudah tersaring atau sudah hilang).',
    },
    {
      name: 'update',
      type: 'boolean',
      description:
        'Geser nomor @n entri yang hanya bergeser (sidik literal SAMA persis). Sidik berubah tidak diterima otomatis.',
    },
    {
      name: 'accept',
      type: 'string[]',
      valueName: 'berkas#kunci[=kunciBaru]',
      description:
        'Dengan --update: terima kueri yang isinya berubah (sidik berbeda) setelah meninjau alasannya; dapat berulang.',
    },
    {
      name: 'add',
      type: 'string',
      valueName: 'berkas:baris',
      description:
        'Daftarkan kemunculan yang sah tanpa penyaring ke SOFT_DELETE_EXEMPT (butuh --reason).',
    },
    {
      name: 'reason',
      type: 'string',
      valueName: 'teks',
      description: `Dengan --add: alasan spesifik kueri itu (minimal 30 karakter, 5 kata; bukan teks umum).`,
    },
    {
      name: 'table',
      type: 'string',
      valueName: 'tabel',
      description: 'Dengan --add: bila baris memuat beberapa tabel, pilih tabelnya.',
    },
    DRY_RUN_OPTION,
  ],
  examples: [
    'bun run qc guard:soft-delete',
    'bun run qc guard:soft-delete --explain server/src/modules/item/repo.ts:123',
    'bun run qc guard:soft-delete --prune --dry-run',
    'bun run qc guard:soft-delete --update',
    'bun run qc guard:soft-delete --add server/src/modules/item/repo.ts:123 --reason "Penampil rujukan: nama merk tetap tampil walau merk terhapus"',
  ],
  async run(ctx) {
    if (ctx.args.positionals.length > 0) {
      throw new UsageError(`Argumen berlebih: ${ctx.args.positionals.join(' ')}`);
    }
    const explain = ctx.args.string('explain');
    const add = ctx.args.string('add');
    const prune = ctx.args.flag('prune');
    const update = ctx.args.flag('update');
    const check = ctx.args.flag('check');
    const accept = ctx.args.list('accept');
    const reason = ctx.args.string('reason');
    const table = ctx.args.string('table');
    const dryRun = ctx.args.flag('dry-run');

    const chosen = [check, explain !== undefined, prune, update, add !== undefined].filter(
      Boolean,
    ).length;
    if (chosen > 1) {
      throw new UsageError(
        'Pilih satu mode saja: --check, --explain, --prune, --update, atau --add.',
      );
    }
    if (accept.length > 0 && !update) throw new UsageError('--accept hanya bersama --update.');
    if ((reason !== undefined || table !== undefined) && add === undefined) {
      throw new UsageError('--reason dan --table hanya bersama --add.');
    }
    if (dryRun && !(prune || update || add !== undefined)) {
      throw new UsageError('--dry-run hanya untuk --prune, --update, atau --add.');
    }

    const ws = loadWorkspace(ctx.fs, ctx.root);
    if (explain !== undefined) return runExplain(ctx, ws, explain);
    if (prune) return runPrune(ctx, ws, dryRun);
    if (update) return runUpdate(ctx, ws, accept, dryRun);
    if (add !== undefined) return runAdd(ctx, ws, add, reason, table, dryRun);
    return runCheck(ctx, ws);
  },
};

export default command;
