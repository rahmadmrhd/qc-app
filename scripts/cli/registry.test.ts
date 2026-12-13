// Tes registry perintah dan titik masuk (`runCli`): penemuan otomatis, penamaan berkas, saran salah ketik, kode keluar.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTempDirSync } from '../../server/test-support/safe-rm';
import { memoryOutput } from './lib/output';
import { fakeDb, fakeExec, fakeNet, fakePrompt, memoryFs, TEST_ROOT } from './lib/testing';
import { CliError, type Command, UsageError } from './lib/types';
import { type BaseContext, runCli } from './main';
import {
  COMMANDS_DIR,
  commandFileName,
  commandFiles,
  findCommand,
  groupCommands,
  isCommand,
  levenshtein,
  loadCommands,
  suggestCommands,
} from './registry';

const stub = (name: string, run: Command['run'] = () => 0): Command => ({
  name,
  summary: `ringkasan ${name}`,
  usage: `bun run qc ${name}`,
  run,
});

describe('perintah yang terdaftar', () => {
  test('semua perintah kontrak ditemukan otomatis dari commands/', async () => {
    const names = (await loadCommands()).map((command) => command.name);
    for (const expected of [
      'list',
      'help',
      'doctor',
      'env:init',
      'db:up',
      'db:down',
      'db:reset',
      'db:status',
      'db:provision',
      'make:migration',
      'make:changelog',
    ]) {
      expect(names, expected).toContain(expected);
    }
    expect(new Set(names).size).toBe(names.length);
  });

  test('tiap berkas di commands/ (selain tes) adalah satu Command bernama sesuai berkasnya', async () => {
    const commands = await loadCommands();
    const files = commandFiles();
    expect(commands.map((command) => commandFileName(command.name))).toEqual(files);
    for (const command of commands) {
      expect(isCommand(command)).toBe(true);
      expect(command.usage.startsWith('bun run qc ')).toBe(true);
      expect(command.summary.length).toBeGreaterThan(5);
    }
  });

  test('semua opsi yang dideklarasikan punya nama unik dan singkatan satu huruf', async () => {
    for (const command of await loadCommands()) {
      const names = (command.options ?? []).map((option) => option.name);
      expect(new Set(names).size, command.name).toBe(names.length);
      const shorts = (command.options ?? []).flatMap((option) =>
        option.short ? [option.short] : [],
      );
      expect(new Set(shorts).size, command.name).toBe(shorts.length);
      for (const short of shorts) expect(short, command.name).toMatch(/^[a-z]$/);
    }
  });
});

describe('loadCommands (folder sementara)', () => {
  const withDir = async (files: Record<string, string>, fn: (dir: string) => Promise<void>) => {
    const dir = mkdtempSync(join(tmpdir(), 'qc-cli-registry-'));
    try {
      for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
      await fn(dir);
    } finally {
      removeTempDirSync(dir);
    }
  };
  const good = (name: string) =>
    `export default { name: '${name}', summary: 'ringkasan', usage: 'bun run qc ${name}', run: () => 0 };\n`;

  test('mengabaikan *.test.ts dan berkas berawalan _, dan memuat sisanya', async () => {
    await withDir(
      {
        'a.ts': good('a'),
        'b-c.ts': good('b:c'),
        'a.test.ts': 'throw new Error("tes tidak boleh dimuat")',
        '_bantu.ts': 'throw new Error("berkas bantu tidak boleh dimuat")',
        'catatan.md': 'bukan ts',
      },
      async (dir) => {
        expect((await loadCommands(dir)).map((command) => command.name)).toEqual(['a', 'b:c']);
      },
    );
  });

  test('berkas yang bukan Command ditolak dengan menyebut berkasnya', async () => {
    await withDir({ 'x.ts': 'export const bantu = 1;\n' }, async (dir) => {
      await expect(loadCommands(dir)).rejects.toThrow('commands/x.ts');
    });
  });

  test('nama perintah harus cocok dengan nama berkas', async () => {
    await withDir({ 'salah.ts': good('lain') }, async (dir) => {
      await expect(loadCommands(dir)).rejects.toThrow('harus berada di berkas lain.ts');
    });
  });

  test('nama perintah tidak sah ditolak', async () => {
    await withDir({ 'x.ts': good('Huruf-Besar') }, async (dir) => {
      await expect(loadCommands(dir)).rejects.toThrow('bukan Command yang sah');
    });
  });
});

describe('isCommand', () => {
  test('menolak bentuk yang salah', () => {
    expect(isCommand(null)).toBe(false);
    expect(isCommand({})).toBe(false);
    expect(isCommand({ name: 'a', summary: 's', usage: 'u' })).toBe(false);
    expect(isCommand({ ...stub('a'), summary: '' })).toBe(false);
    expect(isCommand({ ...stub('a'), name: 'a:b:c' })).toBe(false);
    expect(isCommand({ ...stub('a'), options: 'x' })).toBe(false);
    expect(isCommand(stub('make:migration'))).toBe(true);
  });

  test('commandFileName', () => {
    expect(commandFileName('db:up')).toBe('db-up.ts');
    expect(commandFileName('doctor')).toBe('doctor.ts');
  });
});

describe('saran dan pengelompokan', () => {
  const commands = [
    stub('list'),
    stub('doctor'),
    stub('make:migration'),
    stub('make:changelog'),
    stub('db:up'),
  ];

  test('levenshtein', () => {
    expect(levenshtein('abc', 'abc')).toBe(0);
    expect(levenshtein('abc', 'abd')).toBe(1);
    expect(levenshtein('', 'abc')).toBe(3);
    expect(levenshtein('kitten', 'sitting')).toBe(3);
  });

  test('suggestCommands: salah ketik dan awalan namespace', () => {
    expect(suggestCommands('make:migrasi', commands)[0]).toBe('make:migration');
    expect(suggestCommands('doctr', commands)).toEqual(['doctor']);
    expect(suggestCommands('make:', commands)).toContain('make:migration');
    expect(suggestCommands('zzzzzzzzzz', commands)).toEqual([]);
  });

  test('groupCommands: umum dulu, lalu namespace menurut abjad', () => {
    expect(groupCommands(commands).map((group) => group.namespace)).toEqual(['umum', 'db', 'make']);
    expect(groupCommands(commands)[2]?.commands.map((command) => command.name)).toEqual([
      'make:changelog',
      'make:migration',
    ]);
  });

  test('findCommand', () => {
    expect(findCommand(commands, 'doctor')?.name).toBe('doctor');
    expect(findCommand(commands, 'nope')).toBeUndefined();
  });
});

function base(): BaseContext & { stdout(): string; stderr(): string } {
  const memory = memoryOutput();
  return {
    root: TEST_ROOT,
    out: memory.out,
    fs: memoryFs(),
    exec: fakeExec(),
    db: fakeDb(),
    net: fakeNet(),
    prompt: fakePrompt(),
    env: {},
    now: () => new Date('2026-12-03T14:15:30Z'),
    sleep: async () => {},
    random: () => 'ab',
    isTTY: false,
    bunVersion: '1.4.2',
    stdout: memory.stdout,
    stderr: memory.stderr,
  };
}

describe('runCli (kode keluar)', () => {
  const list: Command = {
    ...stub('list'),
    run(ctx) {
      ctx.out.line(`daftar: ${ctx.commands.map((command) => command.name).join(',')}`);
      return 0;
    },
  };

  test('tanpa argumen, --help, dan -h menjalankan list', async () => {
    for (const argv of [[], ['--help'], ['-h']]) {
      const ctx = base();
      expect(await runCli(argv, ctx, [list])).toBe(0);
      expect(ctx.stdout()).toContain('daftar: list');
    }
  });

  test('perintah tidak dikenal = kode 2 dengan saran', async () => {
    const ctx = base();
    const code = await runCli(['lst'], ctx, [list, stub('doctor')]);
    expect(code).toBe(2);
    expect(ctx.stderr()).toContain('tidak dikenal');
    expect(ctx.stdout()).toContain('Maksudmu: list');
  });

  test('UsageError = kode 2 dengan baris pemakaian; opsi salah juga 2', async () => {
    const ctx = base();
    const bad = stub('x', () => {
      throw new UsageError('argumen salah');
    });
    expect(await runCli(['x'], ctx, [list, bad])).toBe(2);
    expect(ctx.stderr()).toContain('argumen salah');
    expect(ctx.stdout()).toContain('Pemakaian: bun run qc x');
    const ctx2 = base();
    expect(await runCli(['x', '--tidak-ada'], ctx2, [list, bad])).toBe(2);
    expect(ctx2.stderr()).toContain('Opsi tidak dikenal');
  });

  test('CliError = kode 1 dengan petunjuk; galat tak terduga = kode 1 tanpa stack bawaan', async () => {
    const ctx = base();
    const failing = stub('x', () => {
      throw new CliError('gagal', ['coba ini']);
    });
    expect(await runCli(['x'], ctx, [list, failing])).toBe(1);
    expect(ctx.stderr()).toContain('gagal');
    expect(ctx.stdout()).toContain('- coba ini');

    const ctx2 = base();
    const boom = stub('x', () => {
      throw new Error('meledak');
    });
    expect(await runCli(['x'], ctx2, [list, boom])).toBe(1);
    expect(ctx2.stderr()).toContain('Galat tak terduga: meledak');
    expect(ctx2.stdout()).not.toContain('at ');
  });

  test('<perintah> --help mencetak bantuan dan tidak menjalankan perintahnya', async () => {
    const ctx = base();
    let ran = false;
    const command = stub('x', () => {
      ran = true;
      return 0;
    });
    expect(await runCli(['x', '--help'], ctx, [list, command])).toBe(0);
    expect(ran).toBe(false);
    expect(ctx.stdout()).toContain('bun run qc x');
  });

  test('kode keluar perintah diteruskan', async () => {
    expect(await runCli(['x'], base(), [list, stub('x', () => 7)])).toBe(7);
  });

  test('perintah asli: list, help <perintah>, dan help perintah tak dikenal', async () => {
    const ctx = base();
    expect(await runCli(['list'], ctx)).toBe(0);
    expect(ctx.stdout()).toContain('make:migration');
    expect(ctx.stdout()).toContain('db:provision');

    const ctx2 = base();
    expect(await runCli(['help', 'make:changelog'], ctx2)).toBe(0);
    expect(ctx2.stdout()).toContain('--slug');

    const ctx3 = base();
    expect(await runCli(['help', 'make:migrasi'], ctx3)).toBe(2);
    expect(ctx3.stderr()).toContain('Maksudmu: make:migration');
  });

  test('COMMANDS_DIR menunjuk folder commands di sebelah registry', () => {
    expect(COMMANDS_DIR.replaceAll('\\', '/')).toMatch(/scripts\/cli\/commands$/);
  });
});
