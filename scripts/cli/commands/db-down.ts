// `bun run qc db:down`: mematikan MariaDB lokal. `--volumes` ikut menghapus datanya.
import { join } from 'node:path';
import { composeArgv, composeEnv, composePort, requireDocker } from '../lib/docker';
import { LOCAL_DB } from '../lib/local-db';
import { CliError, type Command, UsageError } from '../lib/types';

const command: Command = {
  name: 'db:down',
  summary: 'Mematikan MariaDB lokal (--volumes: hapus juga datanya).',
  usage: 'bun run qc db:down [--volumes]',
  options: [
    {
      name: 'volumes',
      type: 'boolean',
      description: `Hapus juga volume data (${LOCAL_DB.volume}): SEMUA data DB lokal hilang.`,
    },
  ],
  examples: ['bun run qc db:down', 'bun run qc db:down --volumes'],
  async run(ctx) {
    if (ctx.args.positionals.length > 0) {
      throw new UsageError(`Argumen berlebih: ${ctx.args.positionals.join(' ')}`);
    }
    const volumes = ctx.args.flag('volumes');
    await requireDocker(ctx);
    if (volumes)
      ctx.out.warn(`Volume ${LOCAL_DB.volume} akan dihapus: semua data DB lokal hilang.`);
    ctx.out.step('Mematikan MariaDB lokal');
    const result = await ctx.exec.run(
      composeArgv(ctx.root, 'down', ...(volumes ? ['--volumes'] : [])),
      {
        cwd: join(ctx.root, 'deploy'),
        env: composeEnv(composePort(undefined, ctx.env[LOCAL_DB.portEnv])),
        inherit: true,
      },
    );
    if (result.code !== 0) throw new CliError(`docker compose gagal (kode ${result.code}).`);
    ctx.out.success(
      volumes ? 'DB lokal dimatikan dan datanya dihapus.' : 'DB lokal dimatikan (data tetap ada).',
    );
    return 0;
  },
};

export default command;
