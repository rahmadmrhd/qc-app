// `bun run qc db:status`: status kontainer DB lokal (bila Docker ada) dan uji koneksi memakai konfigurasi server/.env.
import { join } from 'node:path';
import { classifyDbError, type DbTarget } from '../lib/db';
import {
  composeArgv,
  composeEnv,
  composePort,
  localAppTarget,
  NO_DOCKER_HINTS,
} from '../lib/docker';
import { resolveAppDb } from '../lib/env-files';
import { LOCAL_DB } from '../lib/local-db';
import { type Command, UsageError } from '../lib/types';

const command: Command = {
  name: 'db:status',
  summary: 'Status DB lokal (kontainer Docker bila ada) dan uji koneksi dari server/.env.',
  usage: 'bun run qc db:status',
  async run(ctx) {
    if (ctx.args.positionals.length > 0) {
      throw new UsageError(`Argumen berlebih: ${ctx.args.positionals.join(' ')}`);
    }
    const port = composePort(undefined, ctx.env[LOCAL_DB.portEnv]);

    ctx.out.step('Kontainer Docker');
    const ps = await ctx.exec.run(composeArgv(ctx.root, 'ps'), {
      cwd: join(ctx.root, 'deploy'),
      env: composeEnv(port),
    });
    if (ps.notFound) {
      ctx.out.warn('Docker tidak tersedia, jadi status kontainer dilewati.');
      for (const hint of NO_DOCKER_HINTS) ctx.out.dim(`  ${hint}`);
    } else if (ps.code !== 0) {
      ctx.out.warn('Docker ada tetapi tidak menjawab (Docker Desktop belum dinyalakan?).');
    } else {
      const text = ps.stdout.trim();
      ctx.out.line(
        text === '' ? 'Tidak ada kontainer qc-local yang berjalan (bun run qc db:up).' : text,
      );
    }

    ctx.out.step('Koneksi basis data');
    const resolved = resolveAppDb(ctx);
    // Server membaca nilai yang berbeda dari berkas: menguji DB lain lalu melaporkan "menjawab" akan menyesatkan.
    if (!resolved.ok && (resolved.reason === 'expansion' || resolved.reason === 'multiline')) {
      ctx.out.error(`server/.env: ${resolved.message}`);
      return 1;
    }
    let target: DbTarget;
    if (resolved.ok) {
      target = resolved.target;
      ctx.out.dim(
        `Dari server/.env: ${target.username}@${target.host}:${target.port}/${target.database ?? ''}`,
      );
    } else {
      target = localAppTarget(port);
      ctx.out.dim(
        `server/.env belum dapat dipakai (${resolved.message}); mencoba DB lokal bawaan di ${target.host}:${target.port}.`,
      );
    }
    if (!(await ctx.net.canConnect(target.host, target.port, 2000))) {
      ctx.out.error(`Tidak ada yang mendengarkan di ${target.host}:${target.port}.`);
      ctx.out.line('  - Docker: bun run qc db:up');
      ctx.out.line('  - Tanpa Docker: nyalakan layanan MariaDB, lalu bun run qc db:provision');
      ctx.out.line('  - Khusus pemilik: bun run db:tunnel di terminal lain');
      return 1;
    }
    try {
      const session = await ctx.db.open(target);
      await session.close();
    } catch (error) {
      ctx.out.error(`Port terbuka tetapi login gagal: ${classifyDbError(error).message}.`);
      ctx.out.line(
        '  Periksa DB_USERNAME/DB_PASSWORD/DB_DATABASE di server/.env, atau jalankan: bun run qc doctor',
      );
      return 1;
    }
    ctx.out.success(`MariaDB menjawab di ${target.host}:${target.port}`);
    return 0;
  },
};

export default command;
