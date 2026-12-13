// `bun run qc db:reset --yes`: hapus data DB lokal lalu buat ulang dari nol (skema qc_dev dan akun dibuat ulang oleh
// skrip init). HANYA menyentuh proyek compose qc-local; tidak menyentuh DB lain (termasuk terowongan pemilik).
import { join } from 'node:path';
import {
  composeArgv,
  composeEnv,
  composePort,
  localAppTarget,
  PORT_OPTION,
  requireDocker,
  runningLocalDb,
  waitForLogin,
} from '../lib/docker';
import { dockerPortFromEnvFile, envInitSteps, warnPortMismatch } from '../lib/env-files';
import { LOCAL_DB, parsePort, printNextSteps } from '../lib/local-db';
import { CliError, type Command, UsageError } from '../lib/types';

const command: Command = {
  name: 'db:reset',
  summary: 'Menghapus data DB lokal lalu membuatnya ulang dari nol (wajib --yes).',
  usage: 'bun run qc db:reset --yes [--port N]',
  options: [
    { name: 'yes', type: 'boolean', description: 'Konfirmasi: semua data DB lokal dihapus.' },
    {
      ...PORT_OPTION,
      description: `Port publish di host. Urutan: --port, variabel ${LOCAL_DB.portEnv}, DB_PORT di server/.env (loopback, selain ${LOCAL_DB.nativePort} dan ${LOCAL_DB.tunnelPort}, dan tidak dipakai server lain), lalu ${LOCAL_DB.dockerPort}.`,
    },
  ],
  examples: ['bun run qc db:reset --yes'],
  async run(ctx) {
    if (ctx.args.positionals.length > 0) {
      throw new UsageError(`Argumen berlebih: ${ctx.args.positionals.join(' ')}`);
    }
    if (!ctx.args.flag('yes')) {
      throw new UsageError(
        `db:reset menghapus SEMUA data DB lokal (volume ${LOCAL_DB.volume}); tambahkan --yes untuk melanjutkan`,
      );
    }
    const flag = ctx.args.string('port');
    const envPort = ctx.env[LOCAL_DB.portEnv];
    let port = composePort(flag, envPort);
    const chosen = flag !== undefined || parsePort(envPort) !== undefined;
    const fromFile = chosen ? undefined : dockerPortFromEnvFile(ctx);
    await requireDocker(ctx);
    if (fromFile !== undefined && fromFile !== port) {
      // Port itu bisa milik server lain (mis. MariaDB sendiri di port tak bawaan): volume terhapus, lalu `up` gagal.
      const taken =
        (await ctx.net.canConnect(LOCAL_DB.host, fromFile, 1000)) &&
        (await runningLocalDb(ctx))?.port !== fromFile;
      if (taken) {
        ctx.out.warn(
          `Port ${fromFile} (DB_PORT di server/.env) sedang dipakai server lain; memakai ${port}.`,
        );
      } else {
        port = fromFile;
        ctx.out.line(`Port ${port} diambil dari DB_PORT di server/.env.`);
      }
    }
    const options = { cwd: join(ctx.root, 'deploy'), env: composeEnv(port), inherit: true };

    ctx.out.step('Menghapus kontainer dan volume DB lokal');
    const down = await ctx.exec.run(composeArgv(ctx.root, 'down', '--volumes'), options);
    if (down.code !== 0) throw new CliError(`docker compose down gagal (kode ${down.code}).`);

    ctx.out.step('Membuat ulang DB lokal');
    const up = await ctx.exec.run(composeArgv(ctx.root, 'up', '-d', '--wait'), options);
    if (up.code !== 0) throw new CliError(`docker compose up gagal (kode ${up.code}).`);

    if (!(await waitForLogin(ctx, localAppTarget(port)))) {
      throw new CliError('DB lokal menyala tetapi akun qc_dev belum bisa login setelah menunggu.', [
        'Lihat log kontainer: docker logs qc-local-db',
      ]);
    }
    ctx.out.success(
      `DB lokal dibuat ulang di ${LOCAL_DB.host}:${port}. Tabel kosong; templat tes dibangun ulang otomatis saat tes pertama.`,
    );
    warnPortMismatch(ctx, port);
    ctx.out.line();
    const portArg = port === LOCAL_DB.dockerPort ? '' : ` --port ${port}`;
    printNextSteps(ctx.out, envInitSteps(ctx, portArg));
    return 0;
  },
};

export default command;
