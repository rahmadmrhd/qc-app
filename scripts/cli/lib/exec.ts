// Menjalankan program luar TANPA shell: argumen selalu array (aman untuk jalur berspasi, mis. folder pengguna Windows).
import type { Exec, ExecOptions, ExecResult } from './types';

function notFound(argv0: string): ExecResult {
  return { code: 127, stdout: '', stderr: `${argv0}: program tidak ditemukan`, notFound: true };
}

export function realExec(): Exec {
  return {
    async run(argv, options: ExecOptions = {}): Promise<ExecResult> {
      const [command] = argv;
      if (command === undefined) throw new Error('argv kosong');
      const inherit = options.inherit === true;
      try {
        const proc = Bun.spawn([...argv], {
          ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
          env: { ...process.env, ...options.env },
          stdin: inherit ? 'inherit' : 'ignore',
          stdout: inherit ? 'inherit' : 'pipe',
          stderr: inherit ? 'inherit' : 'pipe',
        });
        const [stdout, stderr, code] = await Promise.all([
          inherit ? Promise.resolve('') : new Response(proc.stdout).text(),
          inherit ? Promise.resolve('') : new Response(proc.stderr).text(),
          proc.exited,
        ]);
        return { code, stdout, stderr, notFound: false };
      } catch (error) {
        // Bun.spawn melempar (ENOENT) bila program tidak ada di PATH.
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || /not found|ENOENT/i.test(String(error))) return notFound(command);
        throw error;
      }
    },
  };
}
