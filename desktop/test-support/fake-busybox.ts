// `sh -c` mini untuk server SSH palsu (bukan produk): satu panggilan = satu `exec` tanpa terminal
// pada perangkat Ubiquiti (spek 2026-12-05 §3.2). Kode keluar akurat, galat di stderr, lingkungan
// shell baru tiap `exec`, tetapi berkas terlihat antar `exec`. Cukup untuk skrip Ubiquiti contoh
// dan harness spike; bukan shell lengkap (tanpa pipa, blok, atau `cd`).

import type { FakeExecResult, FakeSshServerOptions } from './fake-ssh-server';

export interface BusyboxHost {
  /** Berkas perangkat; dipakai bersama semua `exec`. */
  localFiles: Map<string, Buffer>;
  scpSource: FakeSshServerOptions['scpSource'];
}

type Operator = ';' | '&&' | '||';
type Redirect = '<' | '>' | '>>';

interface Step {
  /** Pemisah sebelum langkah ini. */
  op: Operator;
  text: string;
}

interface Command {
  words: string[];
  redirects: Partial<Record<Redirect, string>>;
}

interface Output {
  stdout: string;
  stderr: string;
  delayMs: number;
  waitStdinEof: boolean;
}

interface Done {
  code: number;
  stdout?: string;
  stderr?: string;
}

/** Pisah pada `;`, `&&`, `||`, dan baris baru di luar kutip. */
function splitSteps(script: string): Step[] {
  const steps: Step[] = [];
  let op: Operator = ';';
  let text = '';
  let quote = '';
  for (let i = 0; i < script.length; i += 1) {
    const ch = script.charAt(i);
    if (ch === '\\' && quote !== "'") {
      i += 1;
      text += ch + script.charAt(i);
      continue;
    }
    if (quote) {
      if (ch === quote) quote = '';
      text += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      text += ch;
      continue;
    }
    const pair = script.slice(i, i + 2);
    const next: Operator | null =
      pair === '&&' || pair === '||' ? pair : ch === ';' || ch === '\n' ? ';' : null;
    if (next === null) {
      text += ch;
      continue;
    }
    steps.push({ op, text });
    op = next;
    text = '';
    if (pair === next) i += 1;
  }
  steps.push({ op, text });
  return steps.filter((step) => step.text.trim() !== '');
}

/** Memecah satu perintah menjadi kata (kutip dibuang, `$NAMA` diisi) dan pengalihan. */
function parseCommand(text: string, env: ReadonlyMap<string, string>): Command {
  const command: Command = { words: [], redirects: {} };
  let word: string | null = null;
  let redirect: Redirect | null = null;
  let quote = '';
  const add = (part: string): void => {
    word = (word ?? '') + part;
  };
  const end = (): void => {
    if (word === null) return;
    if (redirect) command.redirects[redirect] = word;
    else command.words.push(word);
    word = null;
    redirect = null;
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (quote === "'") {
      if (ch === quote) quote = '';
      else add(ch);
      continue;
    }
    if (ch === '\\') {
      const next = text.charAt(i + 1);
      // Di dalam kutip ganda `\` hanya melepas `$`, backtick, `"`, dan `\`.
      if (quote && !'$`"\\'.includes(next)) add(ch);
      else {
        add(next);
        i += 1;
      }
      continue;
    }
    const variable = ch === '$' ? /^\$([A-Za-z_]\w*)/.exec(text.slice(i)) : null;
    if (variable) {
      add(env.get(variable[1] as string) ?? '');
      i += variable[0].length - 1;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = '';
      else add(ch);
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      add('');
    } else if (ch === ' ' || ch === '\t' || ch === '\r') {
      end();
    } else if (ch === '<' || ch === '>') {
      end();
      redirect = text.startsWith('>>', i) ? '>>' : ch;
      if (redirect === '>>') i += 1;
    } else {
      add(ch);
    }
  }
  end();
  return command;
}

function builtin(
  host: BusyboxHost,
  env: Map<string, string>,
  command: Command,
  output: Output,
): Done {
  const [name = '', ...args] = command.words;
  const files = host.localFiles;
  switch (name) {
    case 'true':
    case 'mkdir':
    case 'cfgmtd':
    case 'fwupdate':
    case '/sbin/fwupdate':
      return { code: 0 };
    case 'false':
      return { code: 1 };
    case 'echo':
      return { code: 0, stdout: `${args.join(' ')}\n` };
    case 'export':
      for (const pair of args) {
        const at = pair.indexOf('=');
        if (at > 0) env.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return { code: 0 };
    case 'sh': {
      const inner = args[1] ?? '';
      const exit = /^exit (\d+)$/.exec(inner);
      return { code: exit ? Number(exit[1]) : runScript(host, new Map(env), inner, output) };
    }
    case 'sleep':
      // Detik, seperti di perangkat.
      output.delayMs += Number(args[0] ?? 0) * 1000;
      return { code: 0 };
    case 'cat': {
      const path = args[0] ?? command.redirects['<'];
      if (path === undefined) {
        // Membaca masukan: tidak selesai sebelum klien menutup stdin.
        output.waitStdinEof = true;
        return { code: 0 };
      }
      const data = files.get(path);
      return data
        ? { code: 0, stdout: data.toString('utf8') }
        : { code: 1, stderr: `cat: can't open '${path}': No such file or directory\n` };
    }
    case 'touch':
      for (const path of args) if (!files.has(path)) files.set(path, Buffer.alloc(0));
      return { code: 0 };
    case 'grep': {
      const [, pattern = '', path = ''] = args;
      const data = files.get(path);
      if (!data) return { code: 2, stderr: `grep: ${path}: No such file or directory\n` };
      return { code: data.toString('utf8').includes(pattern) ? 0 : 1 };
    }
    case 'scp': {
      const [from = '', to = ''] = args;
      const remote = from.slice(from.indexOf(':') + 1);
      const data = host.scpSource?.(remote);
      if (!data) return { code: 1, stderr: `scp: ${remote}: No such file or directory\n` };
      const base = remote.slice(remote.lastIndexOf('/') + 1);
      files.set(to.endsWith('/') ? `${to}${base}` : to, data);
      return { code: 0 };
    }
    case 'wc': {
      const path = command.redirects['<'] ?? '';
      const data = files.get(path);
      return data
        ? { code: 0, stdout: `${data.length}\n` }
        : { code: 1, stderr: `sh: can't open '${path}': No such file or directory\n` };
    }
    case 'rm': {
      const force = args[0] === '-f';
      for (const path of force ? args.slice(1) : args) {
        if (!files.delete(path) && !force) {
          return { code: 1, stderr: `rm: can't remove '${path}': No such file or directory\n` };
        }
      }
      return { code: 0 };
    }
    default:
      return { code: 127, stderr: `sh: ${name}: not found\n` };
  }
}

function runScript(
  host: BusyboxHost,
  env: Map<string, string>,
  script: string,
  output: Output,
): number {
  let status = 0;
  for (const step of splitSteps(script)) {
    if (step.op === '&&' && status !== 0) continue;
    if (step.op === '||' && status === 0) continue;
    const command = parseCommand(step.text, env);
    const done = builtin(host, env, command, output);
    status = done.code;
    output.stderr += done.stderr ?? '';
    const target = command.redirects['>>'] ?? command.redirects['>'];
    if (target === undefined) {
      output.stdout += done.stdout ?? '';
      continue;
    }
    const kept = command.redirects['>>'] === undefined ? undefined : host.localFiles.get(target);
    host.localFiles.set(
      target,
      Buffer.concat([kept ?? Buffer.alloc(0), Buffer.from(done.stdout ?? '')]),
    );
  }
  return status;
}

export function runBusybox(host: BusyboxHost, script: string): FakeExecResult {
  const output: Output = { stdout: '', stderr: '', delayMs: 0, waitStdinEof: false };
  const code = runScript(host, new Map([['HOME', '/etc/persistent']]), script, output);
  return { ...output, code };
}
