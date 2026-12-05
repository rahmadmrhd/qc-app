import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ClDriver } from './countrylock-bundle';
import {
  formatInjectIssue,
  INJECT_LINE_MESSAGES,
  type InjectCommand,
  type InjectLineIssue,
  prepareInjectScript,
} from './countrylock-inject-lines';

const FIXTURES = join(import.meta.dir, '..', 'countrylock', 'fixtures', 'country-lock2');
const FOLDERS: Record<ClDriver, string> = { mikrotik: 'MIKROTIK', ubiquiti: 'UBIQUITI' };
const DRIVERS: readonly ClDriver[] = ['mikrotik', 'ubiquiti'];

const sample = (driver: ClDriver, name: string): string =>
  readFileSync(join(FIXTURES, FOLDERS[driver], name), 'utf8');

function commands(text: string, driver: ClDriver): InjectCommand[] {
  const result = prepareInjectScript(text, driver);
  if (!result.ok) throw new Error(`ditolak: ${JSON.stringify(result.issues)}`);
  return result.commands;
}

const sends = (text: string, driver: ClDriver): string[] =>
  commands(text, driver).map((command) => command.send);

function issues(text: string, driver: ClDriver): InjectLineIssue[] {
  const result = prepareInjectScript(text, driver);
  return result.ok ? [] : result.issues;
}

const found = (text: string, driver: ClDriver) =>
  issues(text, driver).map(({ line, code }) => ({ line, code }));

describe('prepareInjectScript: skrip contoh', () => {
  test('17 skrip contoh lolos tanpa temuan', () => {
    let total = 0;
    for (const driver of DRIVERS) {
      for (const name of readdirSync(join(FIXTURES, FOLDERS[driver]))) {
        if (!name.endsWith('.txt')) continue;
        total += 1;
        expect([name, issues(sample(driver, name), driver)]).toEqual([name, []]);
      }
    }
    expect(total).toBe(17);
  });

  test('Mikrotik contoh: 4 perintah, /quit dibuang walau tanpa akhir baris', () => {
    const text = sample('mikrotik', 'mikrotik-2.txt');
    expect(text.endsWith('/quit')).toBe(true);
    expect(commands(text, 'mikrotik').map((command) => command.sourceLine)).toEqual([1, 3, 5, 7]);
    for (const name of ['mikrotik-hapac2.txt', 'mikrotik-mantbox.txt']) {
      expect(commands(sample('mikrotik', name), 'mikrotik')).toHaveLength(5);
    }
    for (const name of readdirSync(join(FIXTURES, FOLDERS.mikrotik))) {
      expect(sends(sample('mikrotik', name), 'mikrotik')).not.toContain('/quit');
    }
  });

  test('Ubiquiti contoh: export ditempel', () => {
    const xw = commands(sample('ubiquiti', 'XW.txt'), 'ubiquiti');
    expect(xw.map((command) => command.sourceLine)).toEqual([2, 3, 4, 5, 6]);
    for (const command of xw) {
      expect(command.send).toBe(`export HOME=/var/etc/persistent; ${command.display}`);
      expect(command.display).not.toContain('export');
    }
    const m = commands(sample('ubiquiti', 'M.txt'), 'ubiquiti');
    expect(m).toHaveLength(4);
    expect(m.at(-1)?.display).toBe('cfgmtd -w -p /tmp/');
  });
});

describe('prepareInjectScript: prapemrosesan', () => {
  test('CRLF dan BOM', () => {
    expect(commands('\uFEFF/ip a\r\n/quit', 'mikrotik')).toEqual([
      { sourceLine: 1, send: '/ip a', display: '/ip a' },
    ]);
    expect(commands('/a\r/b', 'mikrotik').map((command) => command.sourceLine)).toEqual([1, 2]);
  });

  test('baris kosong dan komentar penuh dibuang tanpa menggeser nomor baris', () => {
    expect(commands('#!/bin/sh\n\n  # catatan "x { \\\n \t \n  echo 1  ', 'ubiquiti')).toEqual([
      { sourceLine: 5, send: 'echo 1', display: 'echo 1' },
    ]);
    expect(commands('# a\n\n/b', 'mikrotik')).toEqual([
      { sourceLine: 3, send: '/b', display: '/b' },
    ]);
  });

  test('/quit hanya dilewati pada Mikrotik, juga dengan satu ; di ujung', () => {
    for (const quit of ['/quit', '  /quit  ', '/quit;', '/quit ;']) {
      expect(issues(quit, 'mikrotik').map((issue) => issue.code)).toEqual(['SCRIPT_EMPTY']);
      expect([quit, sends(`/a\n${quit}\n\n# selesai`, 'mikrotik')]).toEqual([quit, ['/a']]);
    }
    expect(sends('/a\n/quit\n/quit;', 'mikrotik')).toEqual(['/a']);
    expect(sends('/quit', 'ubiquiti')).toEqual(['/quit']);
  });

  test('/quit di ujung baris gabungan tidak ikut dikirim, tetapi tetap ditampilkan', () => {
    for (const line of ['/a; /quit', '/a; /quit;', '/a ;; /quit ;']) {
      expect(commands(line, 'mikrotik')).toEqual([{ sourceLine: 1, send: '/a', display: line }]);
    }
    expect(sends('/a "x;/quit"; /b; /quit', 'mikrotik')).toEqual(['/a "x;/quit"; /b']);
    expect(sends('/a ";/quit"', 'mikrotik')).toEqual(['/a ";/quit"']);
    expect(found(':local a 1; /quit', 'mikrotik')).toEqual([{ line: 1, code: 'MT_VAR_ALONE' }]);
  });

  test('/quit yang masih diikuti perintah ditolak pada barisnya, urut baris', () => {
    expect(found('/quit\n/a', 'mikrotik')).toEqual([{ line: 1, code: 'MT_QUIT_NOT_LAST' }]);
    expect(found('/a\n/quit;\n# c\n/b', 'mikrotik')).toEqual([
      { line: 2, code: 'MT_QUIT_NOT_LAST' },
    ]);
    expect(found('/quit\n:local x 1\n/quit\n/b', 'mikrotik')).toEqual([
      { line: 1, code: 'MT_QUIT_NOT_LAST' },
      { line: 2, code: 'MT_VAR_ALONE' },
      { line: 3, code: 'MT_QUIT_NOT_LAST' },
    ]);
    expect(found('/a; /quit; /b', 'mikrotik')).toEqual([{ line: 1, code: 'MT_QUIT_NOT_LAST' }]);
    expect(found('/a; /quit\n/b', 'mikrotik')).toEqual([{ line: 1, code: 'MT_QUIT_NOT_LAST' }]);
    expect(found('/a ";/quit;"\n/b', 'mikrotik')).toEqual([]);
  });

  test.each([
    ['mikrotik', ''],
    ['mikrotik', '# catatan\n\n   '],
    ['mikrotik', '/quit'],
    ['mikrotik', '/quit;\n/quit'],
    ['ubiquiti', ''],
    ['ubiquiti', '\uFEFF# catatan'],
    ['ubiquiti', 'export A=1\nexport B=2\n'],
  ] as const)('%s %j tanpa perintah ditolak tanpa nomor baris di pesannya', (driver, text) => {
    const [issue, ...rest] = issues(text, driver);
    expect(rest).toEqual([]);
    expect(issue).toEqual({
      line: 1,
      code: 'SCRIPT_EMPTY',
      message: INJECT_LINE_MESSAGES.SCRIPT_EMPTY,
    });
    if (issue === undefined) throw new Error('seharusnya ditolak');
    expect(formatInjectIssue(issue)).toBe(
      `Skrip tidak dapat dikirim: ${INJECT_LINE_MESSAGES.SCRIPT_EMPTY}`,
    );
  });

  test('export berurutan ditempel ke setiap perintah sesudahnya', () => {
    expect(sends('echo 0\nexport A=1\n  export B="x y"  \necho $A\necho $B', 'ubiquiti')).toEqual([
      'echo 0',
      'export A=1; export B="x y"; echo $A',
      'export A=1; export B="x y"; echo $B',
    ]);
  });

  test('export bernilai tetap dalam berbagai kutip ditempel', () => {
    expect(sends("export Q='a$b'\necho 1", 'ubiquiti')).toEqual(["export Q='a$b'; echo 1"]);
    expect(sends('export P="a\\$b"\necho 1', 'ubiquiti')).toEqual(['export P="a\\$b"; echo 1']);
    expect(sends("export P='a'\\''$b'\necho 1", 'ubiquiti')).toEqual([
      "export P='a'\\''$b'; echo 1",
    ]);
    expect(sends('export E=\necho 1', 'ubiquiti')).toEqual(['export E=; echo 1']);
  });

  test('Mikrotik: satu ; di ujung dibuang dari yang dikirim, bukan dari yang ditampilkan', () => {
    expect(commands('/a;', 'mikrotik')).toEqual([{ sourceLine: 1, send: '/a', display: '/a;' }]);
    expect(sends('/a ;', 'mikrotik')).toEqual(['/a']);
    expect(sends('/a ";"', 'mikrotik')).toEqual(['/a ";"']);
    expect(sends('/a;;', 'mikrotik')).toEqual(['/a;']);
  });
});

describe('prepareInjectScript: baris yang ditolak', () => {
  test.each([
    ['mikrotik', '/a\n:local x 1', 2, 'MT_VAR_ALONE'],
    ['mikrotik', ':global x 1;', 1, 'MT_VAR_ALONE'],
    ['mikrotik', ':local x [/a; /b]', 1, 'MT_VAR_ALONE'],
    ['mikrotik', '/a \\', 1, 'CONTINUED_LINE'],
    ['mikrotik', '/a "b', 1, 'CONTINUED_LINE'],
    ['mikrotik', '/a "b\\"', 1, 'CONTINUED_LINE'],
    ['mikrotik', 'ip address print', 1, 'MT_NOT_ABSOLUTE'],
    ['mikrotik', '{ :local x 1; :put $x }', 1, 'MT_NOT_ABSOLUTE'],
    ['mikrotik', ':if (1) do={ :put 1', 1, 'MT_BRACES'],
    ['mikrotik', '/a }{', 1, 'MT_BRACES'],
    ['mikrotik', '/ip a # c', 1, 'MT_TRAILING_COMMENT'],
    ['mikrotik', '/ip a\t#c', 1, 'MT_TRAILING_COMMENT'],
    ['mikrotik', '/ip a # don"t {', 1, 'MT_TRAILING_COMMENT'],
    ['ubiquiti', 'echo a \\', 1, 'CONTINUED_LINE'],
    ['ubiquiti', "echo 'a", 1, 'CONTINUED_LINE'],
    ['ubiquiti', 'echo "a\\"', 1, 'CONTINUED_LINE'],
    ['ubiquiti', 'export P=$X', 1, 'UB_EXPORT_DYNAMIC'],
    ['ubiquiti', 'export P=`id`', 1, 'UB_EXPORT_DYNAMIC'],
    ['ubiquiti', 'export P=$(date +%s)', 1, 'UB_EXPORT_DYNAMIC'],
    ['ubiquiti', 'export P="a$b"', 1, 'UB_EXPORT_DYNAMIC'],
    ['ubiquiti', 'export A B', 1, 'UB_EXPORT_FORM'],
    ['ubiquiti', 'export A', 1, 'UB_EXPORT_FORM'],
    ['ubiquiti', 'export A=1 B=2', 1, 'UB_EXPORT_FORM'],
    ['ubiquiti', 'export', 1, 'UB_EXPORT_FORM'],
    ['ubiquiti', 'export A=1;', 1, 'UB_EXPORT_FORM'],
    ['ubiquiti', 'export A=1 # catatan', 1, 'UB_EXPORT_FORM'],
    ['ubiquiti', 'export A=1&', 1, 'UB_EXPORT_FORM'],
    ['ubiquiti', 'cd /tmp', 1, 'UB_STATE_ALONE'],
    ['ubiquiti', 'read x', 1, 'UB_STATE_ALONE'],
    ['ubiquiti', 'A=1', 1, 'UB_STATE_ALONE'],
    ['ubiquiti', 'A=1 B="x y"', 1, 'UB_STATE_ALONE'],
    ['ubiquiti', 'cd /tmp;', 1, 'UB_STATE_ALONE'],
    ['ubiquiti', 'cd /tmp 2>&1', 1, 'UB_STATE_ALONE'],
    ['ubiquiti', 'cd /tmp &>/f', 1, 'UB_STATE_ALONE'],
    ['ubiquiti', 'read x <&3', 1, 'UB_STATE_ALONE'],
    ['ubiquiti', 'sleep 1 & fi', 1, 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'x & if a; then b', 1, 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'A=$(date +%s)', 1, 'UB_STATE_ALONE'],
    ['ubiquiti', 'A=`date +%s`', 1, 'UB_STATE_ALONE'],
    ['ubiquiti', 'A=1 # catatan', 1, 'UB_STATE_ALONE'],
    ['ubiquiti', 'if true; then echo 1', 1, 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'for i in 1 2; do echo $i', 1, 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'while true; do if a; then b; done', 1, 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'echo 1; done', 1, 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'true && ! until false', 1, 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'case $x in', 1, 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'cat <<EOF', 1, 'UB_HEREDOC'],
  ] as const)('%s %j ditolak', (driver, text, line, code) => {
    expect(found(text, driver)).toEqual([{ line, code }]);
  });

  test('satu temuan per baris, urut menurut baris', () => {
    expect(found('cd /tmp\necho ok\ncat <<EOF', 'ubiquiti')).toEqual([
      { line: 1, code: 'UB_STATE_ALONE' },
      { line: 3, code: 'UB_HEREDOC' },
    ]);
    expect(found('ip a # c {\n/ok\n:local x {', 'mikrotik')).toEqual([
      { line: 1, code: 'MT_NOT_ABSOLUTE' },
      { line: 3, code: 'MT_BRACES' },
    ]);
  });

  test('pesan temuan = pesan tetap menurut kodenya', () => {
    expect(issues('cd /tmp', 'ubiquiti')).toEqual([
      { line: 1, code: 'UB_STATE_ALONE', message: INJECT_LINE_MESSAGES.UB_STATE_ALONE },
    ]);
  });

  test('formatInjectIssue tidak memuat isi baris', () => {
    const [issue] = issues('cd s3cr3t', 'ubiquiti');
    if (issue === undefined) throw new Error('seharusnya ditolak');
    const message = formatInjectIssue(issue);
    expect(message).toBe(`Skrip tidak dapat dikirim: baris 1: ${issue.message}`);
    expect(message).not.toContain('s3cr3t');
  });
});

describe('prepareInjectScript: yang tidak boleh ditolak', () => {
  test.each([
    ['ubiquiti', 'echo "if x"'],
    ['ubiquiti', 'grep -q for /f'],
    ['ubiquiti', 'echo done'],
    ['ubiquiti', 'echo a >> /f'],
    ['ubiquiti', 'echo "a <<EOF"'],
    ['ubiquiti', 'if a; then if b; then c; fi; fi'],
    ['ubiquiti', 'for i in if fi; do echo $i; done'],
    ['ubiquiti', 'case $x in a) echo 1;; *) cd /y && ls;; esac'],
    ['ubiquiti', 'while read x; do echo $x; done</tmp/f'],
    ['ubiquiti', 'cd /x && ls'],
    ['ubiquiti', 'A=1 cmd'],
    ['ubiquiti', 'A=$(date) cmd'],
    ['ubiquiti', 'export A=1; echo $A'],
    ['ubiquiti', 'x & if a; then b; fi'],
    ['ubiquiti', 'for i in 1; do a & done'],
    ['ubiquiti', 'echo a 2>&1'],
    ['ubiquiti', 'cd /x && ls &>/f'],
    ['ubiquiti', "echo 'it''s # {'"],
    ['ubiquiti', "echo a # it's if x <<"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: sintaks shell yang diuji
    ['ubiquiti', 'echo $# ${#x} a#b'],
    ['ubiquiti', 'echo a\\\\'],
    ['ubiquiti', 'echo a\\ #b'],
    ['mikrotik', ':local x 1; :put $x'],
    ['mikrotik', '/user set password="a{b #c\\"d"'],
    ['mikrotik', ':if (1) do={ :put 1 }'],
    ['mikrotik', '/a b=c#d'],
  ] as const)('%s %j lolos', (driver, text) => {
    expect(issues(text, driver)).toEqual([]);
    expect(commands(text, driver)).toHaveLength(1);
  });
});

describe('prepareInjectScript: kurung, grup, dan baris bersambung (spek §5.2 perluasan)', () => {
  test.each([
    ['ubiquiti', 'a &&', 'CONTINUED_LINE'],
    ['ubiquiti', 'a ||', 'CONTINUED_LINE'],
    ['ubiquiti', 'a |', 'CONTINUED_LINE'],
    ['ubiquiti', 'a && # catatan', 'CONTINUED_LINE'],
    ['ubiquiti', '(a', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'echo a)', 'UB_OPEN_BLOCK'],
    ['ubiquiti', '(cd /x))', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'f() {', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'f()', 'UB_OPEN_BLOCK'],
    ['ubiquiti', '{ a;', 'UB_OPEN_BLOCK'],
    ['ubiquiti', '{ a }', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'a; }', 'UB_OPEN_BLOCK'],
    ['ubiquiti', '{ (a; }', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'if a; then (b; fi)', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'echo $(a', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'echo $(a))', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'A=$(cat /f', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'echo $((1+2)', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'x=$(case y in a) b;;)', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'echo `date', 'UB_OPEN_BLOCK'],
    ['ubiquiti', 'echo $((1<<2)); cat <<EOF', 'UB_HEREDOC'],
    ['ubiquiti', 'echo $(cat <<EOF)', 'UB_HEREDOC'],
    ['ubiquiti', 'cat <<-EOF', 'UB_HEREDOC'],
    ['mikrotik', '/a [find', 'MT_BRACES'],
    ['mikrotik', '/a find]', 'MT_BRACES'],
    ['mikrotik', '/a (', 'MT_BRACES'],
    ['mikrotik', '/a )', 'MT_BRACES'],
    ['mikrotik', ':if ([find) do={}', 'MT_BRACES'],
    ['mikrotik', '/a {[}]', 'MT_BRACES'],
  ] as const)('%s %j ditolak (%s)', (driver, text, code) => {
    expect(found(text, driver)).toEqual([{ line: 1, code }]);
  });

  // Sintaks shell yang diuji, bukan templat JavaScript.
  /* biome-ignore-start lint/suspicious/noTemplateCurlyInString: sintaks shell yang diuji */
  test.each([
    ['ubiquiti', '(cd /x)'],
    ['ubiquiti', '(cd /x) && ls'],
    ['ubiquiti', '(export A=1)'],
    ['ubiquiti', 'echo $((1<<2))'],
    ['ubiquiti', 'echo $(( (1<<2) + $((3<<1)) ))'],
    ['ubiquiti', 'A=$((1+2)) cmd'],
    ['ubiquiti', 'echo "a ( { $(" \')\' \\( \\{'],
    ['ubiquiti', 'case $x in a) echo 1;; esac'],
    ['ubiquiti', 'case $x in (a) echo 1;; (b|c) echo 2; esac'],
    ['ubiquiti', 'case "$1" in if) echo;; done|fi) echo;; *) ;; esac'],
    ['ubiquiti', 'case x in a) (cd /y);; b) { c; };; esac'],
    ['ubiquiti', 'case x in esac'],
    ['ubiquiti', 'echo $(case x in a) echo;; esac)'],
    ['ubiquiti', 'echo $(dirname $(readlink /f))'],
    ['ubiquiti', 'echo "$(date)" ${VAR} ${#x} ${y:-a b} ${z%)} ${w:-$(date)}'],
    // `}` di dalam `$(...)` milik perintah di dalamnya, bukan penutup `${`.
    ['ubiquiti', 'echo ${v:-$(echo })} ${w:-$(echo ${x})}'],
    ['ubiquiti', '[ -f /x ] && cat /x'],
    ['ubiquiti', 'test -f /x || { echo no; exit 1; }'],
    ['ubiquiti', 'if a; then { b; }; fi'],
    ['ubiquiti', '{ if a; then b; fi }'],
    ['ubiquiti', 'echo { } }'],
    ['ubiquiti', 'find /tmp -name x -exec rm {} \\;'],
    ['ubiquiti', 'grep -q "{ipServer} ssh-rsa" /f || echo {ipServer} ssh-rsa {sshKey} >> /f'],
    ['ubiquiti', 'scp {usernameServer}@{ipServer}:/temp/a.bin /tmp/a.bin'],
    ['ubiquiti', 'f() { echo 1; }; f'],
    ['ubiquiti', 'for f in $(ls /tmp); do echo $f; done'],
    ['ubiquiti', 'case $(uname -r) in 2.*) a;; esac'],
    ['ubiquiti', 'echo `date` `echo )`'],
    ['ubiquiti', '{ a; }>/tmp/log 2>&1'],
    ['ubiquiti', 'if a; then b; fi>>/f'],
    ['mikrotik', '/ip arp remove [find]'],
    ['mikrotik', ':put [:len [/ip find where name="a)"]]'],
    ['mikrotik', ':foreach i in=[/ip find] do={ :put ($i + 1) }'],
    ['mikrotik', '/tool fetch address={ipTarget} user="{usernameTarget}" src-path=/temp/a'],
    ['mikrotik', ':put "[({"'],
  ] as const)('%s %j lolos', (driver, text) => {
    expect(issues(text, driver)).toEqual([]);
    expect(commands(text, driver)).toHaveLength(1);
  });
  /* biome-ignore-end lint/suspicious/noTemplateCurlyInString: sintaks shell yang diuji */

  test('sarang yang sangat dalam ditolak tanpa kehabisan stack dan tanpa lama', () => {
    const started = performance.now();
    for (const text of [
      '('.repeat(100_000),
      '{ '.repeat(100_000),
      'case x in a) '.repeat(15_000),
      '$('.repeat(100_000),
      '$(('.repeat(60_000),
      'f() { '.repeat(30_000),
    ]) {
      expect(found(text, 'ubiquiti')).toEqual([{ line: 1, code: 'UB_OPEN_BLOCK' }]);
    }
    expect(found('['.repeat(100_000).replace('[', '/['), 'mikrotik')).toEqual([
      { line: 1, code: 'MT_BRACES' },
    ]);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('prepareInjectScript: baris yang hanya mengubah keadaan (spek §5.2 perluasan)', () => {
  test.each([
    '. /etc/profile',
    'source /etc/profile',
    'readonly A=1',
    'local a',
    'unset A',
    'umask 077',
    'set -e',
    "trap 'rm /tmp/x' EXIT",
    'alias l=ls',
    'ulimit -n 64',
    'exec',
    'exec >/tmp/log 2>&1',
    'exec 3< /tmp/f',
    'f() { echo 1; }',
    'f () (echo 1)',
    'cd /a; cd /b',
    '{ cd /a; }',
    '{ cd /a; cd /b; } 2>/dev/null',
    '{ cd /a; } >> /tmp/log',
    '! cd /x',
    'set -e && cd /x',
    'cd /a | cd /b',
    'A=1; B=2',
    'A=1 cd /x',
    'A=1 >/tmp/x',
    'cd>/tmp/x',
    'export A=1; cd /x',
    'export A=1; export B=2',
    '{ export A=1; }',
    'f() { echo 1; }; umask 077',
  ])('ubiquiti %j ditolak (UB_STATE_ALONE)', (text) => {
    expect(found(text, 'ubiquiti')).toEqual([{ line: 1, code: 'UB_STATE_ALONE' }]);
  });

  test.each([':local a 1; :local b 2', ':global x 1; :local y 2;'])(
    'mikrotik %j ditolak (MT_VAR_ALONE)',
    (text) => {
      expect(found(text, 'mikrotik')).toEqual([{ line: 1, code: 'MT_VAR_ALONE' }]);
    },
  );

  test.each([
    ['ubiquiti', 'x || true'],
    ['ubiquiti', 'A=1 cmd'],
    ['ubiquiti', 'cd /x && ls'],
    ['ubiquiti', 'cd /x || exit 1'],
    ['ubiquiti', '[ -d /x ] && cd /x'],
    ['ubiquiti', 'set -e; cmd'],
    ['ubiquiti', 'unset A; env'],
    ['ubiquiti', 'umask 077 && touch /x'],
    ['ubiquiti', '. /etc/profile && cmd'],
    ['ubiquiti', 'exec /bin/sh -c true'],
    ['ubiquiti', 'f() { :; }; f'],
    ['ubiquiti', 'cd /x; (cd /y)'],
    ['ubiquiti', '(umask 077)'],
    ['ubiquiti', 'if true; then cd /x; fi'],
    ['ubiquiti', 'case $x in a) cd /y;; esac'],
    ['ubiquiti', '{ cd /a; ls; }'],
    ['ubiquiti', 'cd /x; > /tmp/y'],
    ['ubiquiti', '> /tmp/y'],
    ['ubiquiti', 'read x < /tmp/f && echo $x'],
    ['ubiquiti', 'cat /f | read x'],
    ['ubiquiti', 'settings=1 printenv'],
    ['mikrotik', ':local a 1; :put $a'],
    ['mikrotik', ':global a 1; :do { :local b 2 }'],
    ['mikrotik', ':localx 1'],
  ] as const)('%s %j lolos', (driver, text) => {
    expect(issues(text, driver)).toEqual([]);
    expect(commands(text, driver)).toHaveLength(1);
  });
});

describe('prepareInjectScript: susunan baris yang rusak (spek §5.2 tambahan kedua)', () => {
  test.each([
    '| a',
    '&& a',
    '|| a',
    '; a',
    'x & ; y',
    'a &&& b',
    'a && ; b',
    'a; ; b',
    'then x',
    'do x',
    'else x',
    'x; elif y',
    'if a; fi',
    'if a; b; fi',
    'if then x; fi',
    'if a; then; b; fi',
    'if a; then fi',
    'if a; then b; else fi',
    'if a; then b; do c; fi',
    'if a; then b; else c; else d; fi',
    'if a; then b; else c; elif d; then e; fi',
    'while a; done',
    'until a; done',
    'while a; then b; done',
    'for i in 1 2; done',
    'for i in 1; x; do y; done',
    'for i in 1; do; x; done',
    'for ; do x; done',
    '{ }',
    '( )',
    '(a &&)',
    '{ a || }',
    '!',
    'echo (a)',
    'echo(a)',
    'find /tmp ( -name a -o -name b )',
    'A=(1 2)',
    'echo > (y)',
    'if a; then b; fi x',
    '{ a; } b',
    '(a) (b)',
  ])('ubiquiti %j ditolak (UB_BAD_SYNTAX)', (text) => {
    expect(found(text, 'ubiquiti')).toEqual([{ line: 1, code: 'UB_BAD_SYNTAX' }]);
  });

  test.each([
    'echo ${a',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: sintaks shell yang diuji
    'echo ${a:-${b}',
    'x=${',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: sintaks shell yang diuji
    'echo ${a:-$(echo }',
  ])('ubiquiti %j ditolak (UB_OPEN_BLOCK)', (text) => {
    expect(found(text, 'ubiquiti')).toEqual([{ line: 1, code: 'UB_OPEN_BLOCK' }]);
  });

  test.each(['shift', 'shift 2', 'getopts ab opt', 'hash -r', 'let x=1', 'cd /a; shift'])(
    'ubiquiti %j ditolak (UB_STATE_ALONE)',
    (text) => {
      expect(found(text, 'ubiquiti')).toEqual([{ line: 1, code: 'UB_STATE_ALONE' }]);
    },
  );

  // Sintaks shell yang diuji, bukan templat JavaScript.
  /* biome-ignore-start lint/suspicious/noTemplateCurlyInString: sintaks shell yang diuji */
  test.each([
    'if a; then b; elif c; then d; else e; fi',
    'if ! a; then b; fi',
    'if { a; } then b; fi',
    'if (a) then b; fi',
    'if if a; then b; fi then c; fi',
    'for i in 1 2; do x; done',
    'for i do x; done',
    'for i in $(ls /tmp); do echo $i; done',
    'while a; do b; done',
    'until a; do b; done',
    'while a; do if b; then c; fi done',
    'case x in a|b) c;; *) d;; esac',
    'case x in a) ;; b) c; esac',
    '! grep -q x f && y',
    'a || b',
    'a & b',
    'a; b &',
    'a | while read l; do :; done',
    '(a) 2>/dev/null | b',
    'if a; then b; fi >/dev/null 2>&1 &',
    '{ a; } > $(echo f)',
    'x >(y)',
    'x <(y) z',
    'echo $()',
    'echo ${a:-${b:-c}} ${d:-$(e)} }',
    'find /tmp \\( -name a -o -name b \\)',
    'eval "$x"',
    'eval cd /x',
    'shifted=1 cmd',
  ])('ubiquiti %j lolos', (text) => {
    expect(issues(text, 'ubiquiti')).toEqual([]);
    expect(commands(text, 'ubiquiti')).toHaveLength(1);
  });
  /* biome-ignore-end lint/suspicious/noTemplateCurlyInString: sintaks shell yang diuji */

  test('${ bersarang sangat dalam diperiksa tanpa lama', () => {
    const started = performance.now();
    expect(found('${'.repeat(100_000), 'ubiquiti')).toEqual([{ line: 1, code: 'UB_OPEN_BLOCK' }]);
    expect(issues(`echo ${'${a:-'.repeat(50_000)}${'}'.repeat(50_000)}`, 'ubiquiti')).toEqual([]);
    expect(found(`${'| '.repeat(100_000).trim()} a`, 'ubiquiti')).toEqual([
      { line: 1, code: 'UB_BAD_SYNTAX' },
    ]);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('prepareInjectScript: baris reboot target (spek 2026-12-05 §5.3)', () => {
  const marked = (text: string, driver: ClDriver = 'mikrotik') =>
    commands(text, driver).map((command) => command.rebootTarget === true);

  test('tiap skrip Mikrotik contoh menandai tepat satu baris: ssh-exec reboot', () => {
    for (const name of readdirSync(join(FIXTURES, FOLDERS.mikrotik))) {
      const found = commands(sample('mikrotik', name), 'mikrotik').filter((c) => c.rebootTarget);
      expect(
        found.map((c) => c.send),
        name,
      ).toHaveLength(1);
      expect(found[0]?.send).toContain('command="/system reboot"');
    }
  });

  test.each([
    '/system ssh-exec address=1.2.3.4 user=admin password="" command="/system reboot"',
    '/system/ssh-exec address=1.2.3.4 user=admin password="a b" command="/system reboot"',
    '/system ssh-exec command="/system reboot" address=1.2.3.4 user=admin;',
    '/system ssh-exec address=1.2.3.4 user=admin password="x \\"y" command="/system reboot"',
  ])('ditandai: %s', (line) => {
    expect(marked(line)).toEqual([true]);
  });

  test.each([
    '/system reboot',
    '/system ssh-exec address=1.2.3.4 user=admin command="/system resource print"',
    '/system ssh-exec address=1.2.3.4 user=admin command="/system reboot; /ip address print"',
    '/system ssh-exec address=1.2.3.4 user=admin password="command=\\"/system reboot\\"" command="/ip arp print"',
    '/system ssh-exec address=1.2.3.4 user=admin command="/system reboot"; :put "x"',
    ':do { /system ssh-exec address=1.2.3.4 user=admin command="/system reboot" } on-error={}',
    '/tool fetch comment="/system ssh-exec" command="/system reboot"',
  ])('tidak ditandai: %s', (line) => {
    expect(marked(line)).toEqual([false]);
  });

  test('Ubiquiti tidak pernah ditandai', () => {
    expect(marked('ssh x command="/system reboot"', 'ubiquiti')).toEqual([false]);
  });
});
