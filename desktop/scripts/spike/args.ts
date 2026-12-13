// Penguraian dan validasi argumen skrip spike. Tanpa sandi di argumen: sandi hanya dari prompt tersembunyi,
// env SPIKE_ROUTER_PASSWORD, atau --empty-password (riwayat PowerShell dan daftar proses tak boleh memuatnya).

export type StageId = 'A' | 'B' | 'C';

export interface SpikeArgs {
  router: string;
  user: string;
  emptyPassword: boolean;
  stages: StageId[];
  adapter: string | undefined;
  restPort: number;
  sshPort: number;
  bigMb: number;
  out: string | undefined;
  yes: boolean;
  cleanupOnly: boolean;
  allowLoopbackForTest: boolean;
  help: boolean;
  /** Hanya untuk tes: port dan lama dengar MNDP, alamat bind. */
  mndpPort: number;
  mndpSeconds: number;
  mndpBind: string;
}

export class ArgsError extends Error {}

const FLAGS = new Set(['empty-password', 'yes', 'cleanup-only', 'allow-loopback-for-test', 'help']);
const VALUES = new Set([
  'router',
  'user',
  'stages',
  'adapter',
  'rest-port',
  'ssh-port',
  'big-mb',
  'out',
  'mndp-port',
  'mndp-seconds',
  'mndp-bind',
]);

export function parseIpv4(text: string): [number, number, number, number] | undefined {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (!m) return undefined;
  const parts = [m[1], m[2], m[3], m[4]].map((p) => Number(p));
  if (parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return undefined;
  return parts as [number, number, number, number];
}

/** RFC1918: 10/8, 172.16/12, 192.168/16. */
export function isPrivateIpv4(text: string): boolean {
  const ip = parseIpv4(text);
  if (!ip) return false;
  const [a, b] = ip;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function isLoopbackIpv4(text: string): boolean {
  const ip = parseIpv4(text);
  return ip !== undefined && ip[0] === 127;
}

function intIn(name: string, text: string, min: number, max: number): number {
  if (!/^\d+$/.test(text)) throw new ArgsError(`--${name} harus bilangan bulat, bukan "${text}"`);
  const value = Number(text);
  if (value < min || value > max) throw new ArgsError(`--${name} harus antara ${min} dan ${max}`);
  return value;
}

export function parseStages(text: string): StageId[] {
  const parts = text.split(',').map((p) => p.trim().toUpperCase());
  const result: StageId[] = [];
  for (const part of parts) {
    if (part !== 'A' && part !== 'B' && part !== 'C') {
      throw new ArgsError(`--stages hanya boleh berisi A, B, C (dipisah koma), bukan "${part}"`);
    }
    if (!result.includes(part)) result.push(part);
  }
  if (result.length === 0) throw new ArgsError('--stages kosong');
  return result.sort();
}

export function parseArgs(argv: readonly string[]): SpikeArgs {
  const raw = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] as string;
    if (token === '--') continue;
    if (!token.startsWith('--')) throw new ArgsError(`argumen tak dikenal: ${token}`);
    const eq = token.indexOf('=');
    const name = token.slice(2, eq === -1 ? undefined : eq);
    if (name === 'password' || name.startsWith('pass')) {
      throw new ArgsError(
        'sandi tidak boleh lewat argumen. Pakai --empty-password, env SPIKE_ROUTER_PASSWORD, atau ketik di prompt.',
      );
    }
    if (FLAGS.has(name)) {
      if (eq !== -1) throw new ArgsError(`--${name} tidak memakai nilai`);
      raw.set(name, true);
    } else if (VALUES.has(name)) {
      let value: string | undefined;
      if (eq !== -1) value = token.slice(eq + 1);
      else {
        i += 1;
        value = argv[i];
      }
      if (value === undefined || value === '') throw new ArgsError(`--${name} butuh nilai`);
      raw.set(name, value);
    } else {
      throw new ArgsError(`argumen tak dikenal: --${name}`);
    }
  }
  const str = (name: string): string | undefined => {
    const v = raw.get(name);
    return typeof v === 'string' ? v : undefined;
  };
  const flag = (name: string): boolean => raw.get(name) === true;

  const help = flag('help');
  const allowLoopbackForTest = flag('allow-loopback-for-test');
  const router = str('router') ?? '';
  if (!help) {
    if (router === '') throw new ArgsError('--router wajib (alamat IP privat router uji)');
    const okLoop = allowLoopbackForTest && isLoopbackIpv4(router);
    if (!isPrivateIpv4(router) && !okLoop) {
      throw new ArgsError(
        `--router ${router} ditolak: hanya alamat privat (10.x, 172.16-31.x, 192.168.x) yang diizinkan`,
      );
    }
  }
  const cleanupOnly = flag('cleanup-only');
  return {
    router,
    user: str('user') ?? 'admin',
    emptyPassword: flag('empty-password'),
    stages: parseStages(str('stages') ?? 'A'),
    adapter: str('adapter'),
    restPort: intIn('rest-port', str('rest-port') ?? '80', 1, 65535),
    sshPort: intIn('ssh-port', str('ssh-port') ?? '22', 1, 65535),
    bigMb: intIn('big-mb', str('big-mb') ?? '11', 1, 200),
    out: str('out'),
    yes: flag('yes'),
    cleanupOnly,
    allowLoopbackForTest,
    help,
    mndpPort: intIn('mndp-port', str('mndp-port') ?? '5678', 1, 65535),
    mndpSeconds: intIn('mndp-seconds', str('mndp-seconds') ?? '12', 1, 120),
    mndpBind: str('mndp-bind') ?? '0.0.0.0',
  };
}

/** Nama adapter Windows dilarang berisi wildcard atau karakter aneh (dipakai sebagai nilai env, bukan perintah). */
export function isSafeAdapterName(name: string): boolean {
  return /^[\p{L}\p{N} ._()#-]{1,64}$/u.test(name);
}

export const HELP_TEXT = `Spike router jump (fase 4). Contoh:
  bun run --cwd desktop scripts/spike/router-jump-spike.ts -- --router 192.168.88.2 --empty-password --stages A
Argumen:
  --router <ip>        wajib, alamat privat RFC1918
  --user admin         pengguna REST/SSH
  --empty-password     router tanpa sandi (selain itu: prompt tersembunyi atau env SPIKE_ROUTER_PASSWORD)
  --stages A,B,C       tahap yang dijalankan (bawaan A)
  --adapter <nama>     nama adapter Windows komputer ini (untuk deteksi port komputer)
  --rest-port 80  --ssh-port 22  --big-mb 11
  --out <folder>       bawaan D:\\Project\\qc-backup\\spike-fase-4\\hasil-<tanggal-jam>
  --cleanup-only       hanya hapus sisa objek/berkas qcspike* lalu keluar
`;
