// `bun run qc db:up`: menyalakan MariaDB lokal lewat Docker (deploy/compose.dev.yml) dan menunggu sampai siap.
import { join } from 'node:path';
import {
  composeArgv,
  composeEnv,
  composePort,
  localAppTarget,
  PORT_OPTION,
  requireDocker,
  waitForLogin,
} from '../lib/docker';
import { envInitSteps, warnPortMismatch } from '../lib/env-files';
import { LOCAL_DB, printNextSteps } from '../lib/local-db';
import { CliError, type Command, UsageError } from '../lib/types';

const command: Command = {
  name: 'db:up',
  summary: 'Menyalakan MariaDB lokal lewat Docker dan menunggu sampai siap.',
  usage: 'bun run qc db:up [--port N]',
  options: [PORT_OPTION],
  examples: ['bun run qc db:up', 'bun run qc db:up --port 3310'],
  async run(ctx) {
    if (ctx.args.positionals.length > 0) {
      throw new UsageError(`Argumen berlebih: ${ctx.args.positionals.join(' ')}`);
    }
    const port = composePort(ctx.args.string('port'), ctx.env[LOCAL_DB.portEnv]);
    await requireDocker(ctx);

    ctx.out.step(`Menyalakan MariaDB lokal (${LOCAL_DB.container}) di ${LOCAL_DB.host}:${port}`);
    const up = await ctx.exec.run(composeArgv(ctx.root, 'up', '-d', '--wait'), {
      cwd: join(ctx.root, 'deploy'),
      env: composeEnv(port),
      inherit: true,
    });
    if (up.code !== 0) {
      throw new CliError(`docker compose gagal (kode ${up.code}).`, [
        `Port ${port} mungkin dipakai proses lain: coba \`bun run qc db:up --port ${port === 3310 ? 3311 : 3310}\` lalu \`bun run qc env:init --force --port <port itu>\`.`,
        'Lihat log kontainer: docker logs qc-local-db',
      ]);
    }

    ctx.out.step('Menunggu MariaDB siap dan akun qc_dev dapat login');
    if (!(await waitForLogin(ctx, localAppTarget(port)))) {
      throw new CliError('MariaDB menyala tetapi akun qc_dev belum bisa login setelah menunggu.', [
        'Lihat log kontainer: docker logs qc-local-db',
        'Skrip init hanya jalan pada volume baru; bila volume lama dibuat dengan kata sandi lain: `bun run qc db:reset --yes`.',
      ]);
    }
    ctx.out.success(`MariaDB lokal siap di ${LOCAL_DB.host}:${port}`);

    warnPortMismatch(ctx, port);

    ctx.out.line();
    const portArg = port === LOCAL_DB.dockerPort ? '' : ` --port ${port}`;
    printNextSteps(ctx.out, envInitSteps(ctx, portArg));
    return 0;
  },
};

export default command;
