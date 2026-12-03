import type { Command, OptionSpec } from './types';

function optionLabel(option: OptionSpec): string {
  const short = option.short !== undefined ? `-${option.short}, ` : '    ';
  const value = option.type === 'boolean' ? '' : ` <${option.valueName ?? 'nilai'}>`;
  return `${short}--${option.name}${value}`;
}

/** Bantuan satu perintah (baris siap cetak). */
export function formatHelp(command: Command): string[] {
  const lines = [command.usage, '', command.summary];
  const options = (command.options ?? []).filter((option) => option.hidden !== true);
  if (options.length > 0) {
    const labels = options.map(optionLabel);
    const width = Math.max(...labels.map((label) => label.length));
    lines.push('', 'Opsi:');
    options.forEach((option, i) => {
      lines.push(`  ${(labels[i] as string).padEnd(width)}  ${option.description}`);
    });
  }
  if ((command.examples ?? []).length > 0) {
    lines.push('', 'Contoh:');
    for (const example of command.examples ?? []) lines.push(`  ${example}`);
  }
  return lines;
}
