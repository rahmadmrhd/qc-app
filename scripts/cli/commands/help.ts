import { formatHelp } from '../lib/help';
import { type Command, UsageError } from '../lib/types';
import { findCommand, suggestCommands } from '../registry';
import list from './list';

const command: Command = {
  name: 'help',
  summary: 'Bantuan satu perintah (pemakaian, opsi, contoh).',
  usage: 'bun run qc help [perintah]',
  examples: ['bun run qc help make:migration'],
  run(ctx) {
    const [name, extra] = ctx.args.positionals;
    if (name === undefined) return list.run(ctx);
    if (extra !== undefined) throw new UsageError('help hanya menerima satu nama perintah');
    const target = findCommand(ctx.commands, name);
    if (!target) {
      const suggestions = suggestCommands(name, ctx.commands);
      throw new UsageError(
        `Perintah "${name}" tidak dikenal.${suggestions.length > 0 ? ` Maksudmu: ${suggestions.join(', ')}?` : ''}`,
      );
    }
    for (const line of formatHelp(target)) ctx.out.line(line);
    return 0;
  },
};

export default command;
