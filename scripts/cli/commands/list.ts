import type { Command } from '../lib/types';
import { groupCommands } from '../registry';

const command: Command = {
  name: 'list',
  summary: 'Daftar semua perintah.',
  usage: 'bun run qc list',
  run(ctx) {
    const groups = groupCommands(ctx.commands);
    const width = Math.max(...ctx.commands.map((item) => item.name.length));
    ctx.out.heading('QC App CLI');
    ctx.out.line('Pemakaian: bun run qc <perintah> [argumen] [opsi]');
    for (const group of groups) {
      ctx.out.line();
      ctx.out.heading(group.namespace === 'umum' ? 'Umum' : group.namespace);
      for (const item of group.commands) {
        ctx.out.line(`  ${item.name.padEnd(width)}  ${item.summary}`);
      }
    }
    ctx.out.line();
    ctx.out.dim('Bantuan satu perintah: bun run qc help <perintah>  (atau tambahkan --help)');
    return 0;
  },
};

export default command;
