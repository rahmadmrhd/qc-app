// Prompt tersembunyi untuk kata sandi (hanya TTY). Tidak memakai `prompt()` bawaan Bun karena isinya tampil di layar.
import { CliError, type Prompt } from './types';

export function realPrompt(): Prompt {
  return {
    secret(question) {
      const stdin = process.stdin;
      if (!stdin.isTTY) {
        return Promise.reject(
          new CliError('Prompt kata sandi hanya tersedia di terminal interaktif.'),
        );
      }
      return new Promise<string>((resolve, reject) => {
        process.stdout.write(question);
        let value = '';
        const finish = (): void => {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
        };
        const onData = (chunk: Buffer | string): void => {
          for (const char of String(chunk)) {
            if (char === '\r' || char === '\n') {
              finish();
              resolve(value);
              return;
            }
            if (char === '\u0003') {
              finish();
              reject(new CliError('Dibatalkan.'));
              return;
            }
            if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
            else if (char >= ' ') value += char;
          }
        };
        stdin.setEncoding('utf8');
        stdin.setRawMode(true);
        stdin.resume();
        stdin.on('data', onData);
      });
    },
  };
}
