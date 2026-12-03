// `bun run qc make:changelog`: menulis fragmen changelog `<komponen>/changelog.d/<yyyymmdd>-<slug>.md`. Aturan isi dan
// nama dipakai langsung dari `scripts/changelog.ts` (`parseFragment`), bukan disalin, jadi hasilnya pasti lolos
// `bun run changelog validate`.
import { wibParts } from '../../../shared/wib';
import { ChangelogError, COMPONENTS, type Component, parseFragment } from '../../changelog';
import { DRY_RUN_OPTION } from '../lib/args';
import { createPlan, printPlan } from '../lib/files';
import { changelogDir } from '../lib/project';
import { type Command, UsageError } from '../lib/types';

const TARGETS = [...COMPONENTS, 'both'] as const;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MAX = 40;

/** Slug dari ringkasan butir pertama: tanpa awalan `tipe(area): `, huruf kecil ASCII, dipisah `-`, maksimal 40 karakter. */
export function slugFromMessage(message: string): string {
  const summary = message.replace(/^[a-z]+(?:\([^)]*\))?:\s*/, '');
  const ascii = summary
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (ascii.length <= SLUG_MAX) return ascii;
  const cut = ascii.slice(0, SLUG_MAX);
  const lastDash = cut.lastIndexOf('-');
  return (lastDash > 10 ? cut.slice(0, lastDash) : cut).replace(/-+$/, '');
}

/** `yyyymmdd` menurut tanggal WIB (konvensi proyek untuk tanggal; hanya lewat `shared/wib.ts`). */
export function wibDateStamp(now: Date): string {
  const { year, month, day } = wibParts(now.getTime());
  return `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
}

const command: Command = {
  name: 'make:changelog',
  summary: 'Menulis fragmen changelog (server, desktop, atau keduanya).',
  usage:
    'bun run qc make:changelog <server|desktop|both> -m "tipe(area): ringkasan" [-m ...] [--slug nama] [--dry-run]',
  options: [
    {
      name: 'message',
      short: 'm',
      type: 'string[]',
      valueName: 'tipe(area): ringkasan',
      description:
        'Satu butir perubahan (wajib; boleh berulang). Tipe: feat, fix, change, refactor, perf, chore, ci, docs, test, build, style.',
    },
    {
      name: 'slug',
      type: 'string',
      valueName: 'nama',
      description:
        'Bagian nama berkas (huruf kecil/angka dipisah "-"). Bawaan: dari ringkasan butir pertama.',
    },
    DRY_RUN_OPTION,
  ],
  examples: [
    'bun run qc make:changelog server -m "feat(item): tambah filter merk"',
    'bun run qc make:changelog both -m "fix(serial): perbaiki hitungan stok" --slug perbaiki-hitungan-stok',
  ],
  run(ctx) {
    const [target, extra] = ctx.args.positionals;
    if (target === undefined || !(TARGETS as readonly string[]).includes(target)) {
      throw new UsageError(`Komponen harus salah satu dari: ${TARGETS.join(', ')}`);
    }
    if (extra !== undefined) throw new UsageError(`Argumen berlebih: ${extra}`);
    const messages = ctx.args.list('message');
    if (messages.length === 0) {
      throw new UsageError('Opsi -m wajib diisi, mis. -m "feat(item): tambah filter merk"');
    }
    for (const message of messages) {
      if (/[\r\n]/.test(message))
        throw new UsageError('Satu -m = satu butir (satu baris, tanpa baris baru)');
    }

    let slug = ctx.args.string('slug');
    if (slug !== undefined) {
      if (!SLUG_PATTERN.test(slug)) {
        throw new UsageError(
          `--slug "${slug}" tidak sah: huruf kecil/angka dipisah "-" (mis. tambah-filter-merk)`,
        );
      }
    } else {
      slug = slugFromMessage(messages[0] as string);
      if (slug === '') {
        throw new UsageError(
          'Slug tidak dapat diturunkan dari ringkasan; isi dengan --slug nama-berkas',
        );
      }
    }

    const name = `${wibDateStamp(ctx.now())}-${slug}.md`;
    const content = `${messages.map((message) => message.trim()).join('\n')}\n`;
    try {
      parseFragment(name, content);
    } catch (error) {
      if (error instanceof ChangelogError) throw new UsageError(error.message);
      throw error;
    }

    const components: Component[] = target === 'both' ? [...COMPONENTS] : [target as Component];
    const plan = createPlan(ctx.fs, ctx.root, ctx.args.flag('dry-run'));
    for (const component of components) plan.create(`${changelogDir(component)}/${name}`, content);
    const result = plan.apply();
    printPlan(ctx.out, result);

    ctx.out.line();
    ctx.out.dim(
      'Fragmen harus berkas BARU di PR ini (menambah baris ke fragmen yang sudah ada di dev tidak dihitung). Periksa: bun run changelog validate server|desktop',
    );
    ctx.out.dim(
      'Perubahan di web/, shared/, dan countrylock/ butuh fragmen server DAN desktop (pakai "both"); desktop/ saja cukup desktop; server/ saja cukup server (keputusan pemilik, CLAUDE.md).',
    );
    ctx.out.dim(
      'Gerbang CI (scripts/changelog-check.ts) saat ini hanya menuntut fragmen server untuk web/, jadi fragmen desktop yang terlupa untuk web/ tidak tertangkap di sana.',
    );
    return 0;
  },
};

export default command;
