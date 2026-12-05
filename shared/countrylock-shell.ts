// Pembaca bentuk satu baris shell (BusyBox ash) untuk pemeriksaan skrip inject (`countrylock-inject-lines`): apakah
// semua kurung, grup, blok, `case`, dan substitusi tertutup di baris itu, dan perintah apa yang ada di dalamnya. Masukan
// = baris yang isi kutip, karakter ter-escape, dan komentarnya sudah disamarkan. Bukan penafsir shell. Murni, dan
// tanpa rekursi agar sarang yang sangat dalam tidak menghabiskan stack.

export interface ShellShape {
  /** Semua kurung, grup, blok, `case`, fungsi, `$(`, `${`, dan backtick tertutup di baris ini. */
  balanced: boolean;
  /** Susunannya pasti galat sintaks: operator tanpa perintah, kata blok di tempat salah, atau kurung sesudah kata. */
  malformed: boolean;
  /** Jumlah perintah (sederhana atau majemuk) di luar subshell, substitusi, dan badan fungsi. */
  commands: number;
  /** Kata perintah pertama bila ia perintah sederhana; substitusi menjadi bagian kata. */
  first: string[];
  /** Ada pemisah atau kurung di tingkat teratas. */
  operators: boolean;
  /** Seluruh perintahnya hanya mengubah keadaan shell (tak terbawa ke `exec` berikutnya). */
  stateOnly: boolean;
}

interface Token {
  text: string;
  /** Menempel pada token sebelumnya (tanpa spasi). */
  glued: boolean;
}

const OPERATORS: ReadonlySet<string> = new Set([';;', ';', '&&', '||', '|', '&', '(', ')']);

/** Kata dan operator. `&` atau `|` yang bagian pengalihan (`2>&1`, `<&3`, `&>berkas`, `>|`) tetap bagian kata. */
function tokenize(code: string): Token[] {
  const tokens: Token[] = [];
  let word = '';
  let glued = false;
  let adjacent = false;
  const endWord = () => {
    if (word === '') return;
    tokens.push({ text: word, glued });
    word = '';
  };
  const append = (text: string) => {
    if (word === '') glued = adjacent;
    word += text;
    adjacent = true;
  };
  for (let i = 0; i < code.length; i += 1) {
    const ch = code.charAt(i);
    const pair = ch + code.charAt(i + 1);
    if (ch === ' ' || ch === '\t') {
      endWord();
      adjacent = false;
    } else if (pair === '>&' || pair === '<&' || pair === '>|' || pair === '&>') {
      append(pair);
      i += 1;
    } else if (';&|()'.includes(ch)) {
      endWord();
      const text = pair === ';;' || pair === '&&' || pair === '||' ? pair : ch;
      tokens.push({ text, glued: adjacent });
      adjacent = true;
      i += text.length - 1;
    } else {
      append(ch);
    }
  }
  endWord();
  return tokens;
}

/** `$((...))` (aritmetika) disamarkan, agar `<<` dan kurung di dalamnya tidak dibaca sebagai shell. */
export function maskArithmetic(code: string): string {
  const closes = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < code.length; i += 1) {
    if (code.charAt(i) === '(') open.push(i);
    else if (code.charAt(i) === ')') {
      const start = open.pop();
      if (start !== undefined) closes.set(start, i);
    }
  }
  let result = '';
  let copied = 0;
  for (let at = code.indexOf('$(('); at >= 0; at = code.indexOf('$((', at + 1)) {
    if (at < copied) continue;
    const outer = closes.get(at + 1);
    if (outer === undefined || closes.get(at + 2) !== outer - 1) continue;
    result += `${code.slice(copied, at)}_`;
    copied = outer + 1;
  }
  return result + code.slice(copied);
}

/**
 * `${...}` (boleh bersarang) menjadi satu `_`, agar isinya tidak dibaca sebagai shell. `null` = ada `${` atau `$(` di
 * dalamnya yang tidak ditutup. `)` tanpa `$(` hanyalah teks (mis. `${z%)}`). Satu lintasan, tanpa rekursi.
 */
function maskParameters(code: string): string | null {
  /** Satu angka per `${` yang terbuka: banyaknya `$(` (beserta kurung di dalamnya) yang belum ditutup. */
  const open: number[] = [];
  let result = '';
  for (let i = 0; i < code.length; i += 1) {
    const ch = code.charAt(i);
    if (ch === '$' && code.charAt(i + 1) === '{') {
      open.push(0);
      i += 1;
    } else if (open.length === 0) {
      result += ch;
    } else if (ch === '(') {
      const depth = open.at(-1) as number;
      if (depth > 0 || code.charAt(i - 1) === '$') open[open.length - 1] = depth + 1;
    } else if (ch === ')') {
      const depth = open.at(-1) as number;
      if (depth > 0) open[open.length - 1] = depth - 1;
    } else if (ch === '}' && open.at(-1) === 0) {
      // Selama masih ada `$(` terbuka, `}` milik perintah di dalamnya (mis. `${x:-$(echo })}`).
      open.pop();
      if (open.length === 0) result += '_';
    }
  }
  return open.length === 0 ? result : null;
}

export const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const FUNCTION_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** Perintah yang efeknya hanya pada keadaan shell. `exec` termasuk hanya bila tanpa perintah (pengalihan saja). */
const STATE_COMMANDS: ReadonlySet<string> = new Set([
  '.',
  'alias',
  'cd',
  'export',
  'getopts',
  'hash',
  'let',
  'local',
  'read',
  'readonly',
  'set',
  'shift',
  'source',
  'trap',
  'ulimit',
  'umask',
  'unset',
]);
/** Pengalihan beserta sasarannya: `>f`, `2>&1`, `>> f`, `3< f`, `&>f`. */
const REDIRECTION = /(?:(?<![^ ])\d+)?(?:&>>|&>|>>|>&|<&|<>|>\||>|<) *[^ <>]*/g;

type Kind = 'state' | 'effect' | 'redirect';

function classify(words: readonly string[]): Kind {
  const bare = words
    .join(' ')
    .replace(REDIRECTION, ' ')
    .split(' ')
    .filter((word) => word !== '');
  if (bare.length === 0) return 'redirect';
  const at = bare.findIndex((word) => !ASSIGNMENT.test(word));
  if (at < 0) return 'state';
  const name = bare[at] as string;
  if (name === 'exec') return bare.length === at + 1 ? 'state' : 'effect';
  return STATE_COMMANDS.has(name) ? 'state' : 'effect';
}

type Mode = 'command' | 'forHeader' | 'caseSubject' | 'casePattern';

interface Frame {
  end: ')' | '}' | 'fi' | 'done' | 'esac';
  /** Isinya tidak dihitung sebagai perintah baris ini (subshell, substitusi, badan fungsi). */
  hidden: boolean;
  /** Blok `if` dan perulangan: menunggu `then`/`do`, di badan, atau sesudah `else`. */
  stage?: 'condition' | 'body' | 'else';
  /** Substitusi: perintah luar yang dilanjutkan sesudah `)`. */
  resume?: { words: string[]; mode: Mode; afterClose: boolean };
}

export function inspectShellLine(source: string): ShellShape {
  const shape: ShellShape = {
    balanced: false,
    malformed: false,
    commands: 0,
    first: [],
    operators: false,
    stateOnly: false,
  };
  const parameters = maskParameters(source);
  if (parameters === null) return shape;
  // Pasangan backtick menjadi bagian kata; backtick tanpa pasangan = belum ditutup.
  const code = parameters.replace(/`[^`]*`/g, '_');
  if (code.includes('`')) return shape;
  const broken = (): ShellShape => {
    shape.malformed = true;
    return shape;
  };
  let state = false;
  let effect = false;

  const tokens = tokenize(code);
  const stack: Frame[] = [];
  let hidden = 0;
  let mode: Mode = 'command';
  let words: string[] = [];
  let headerWords = 0;
  let patternStart = false;
  let functionBody = false;
  let joinNext = false;
  // Sesudah penutup perintah majemuk: pengalihan di sini milik perintah majemuk itu, bukan perintah baru.
  let afterClose = false;
  /** Harus ada perintah sebelum operator atau penutup (sesudah `&&`, `|`, `!`, `then`, `do`, pembuka blok, ...). */
  let need = false;
  /** Kepala `for` sudah ditutup `;`: kata berikutnya harus `do`. */
  let awaitDo = false;

  const count = (kind: 'state' | 'effect') => {
    if (hidden > 0) return;
    shape.commands += 1;
    if (kind === 'state') state = true;
    else effect = true;
  };
  /** `false` = ada perintah langsung sesudah penutup blok tanpa operator di antaranya. */
  const flush = (): boolean => {
    if (words.length === 0) return true;
    const kind = classify(words);
    if (afterClose && kind !== 'redirect') return false;
    if (!afterClose) {
      if (hidden === 0 && shape.commands === 0) shape.first = words;
      count(kind === 'state' ? 'state' : 'effect');
    }
    words = [];
    afterClose = false;
    return true;
  };
  const open = (frame: Frame) => {
    stack.push(frame);
    if (frame.hidden) hidden += 1;
  };
  const close = (end: string): Frame | null => {
    const frame = stack.at(-1);
    if (frame?.end !== end) return null;
    stack.pop();
    if (frame.hidden) hidden -= 1;
    return frame;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const { text, glued } = tokens[i] as Token;
    // `$(...)`, `<(...)`, dan `>(...)`: bagian dari kata yang sedang dibaca.
    if (text === '(' && glued && /[$<>]$/.test(tokens[i - 1]?.text ?? '')) {
      open({ end: ')', hidden: true, resume: { words, mode, afterClose } });
      words = [];
      mode = 'command';
      joinNext = false;
      afterClose = false;
      need = false;
      continue;
    }
    if (mode === 'forHeader') {
      if (text === ';') {
        if (headerWords === 0) return broken();
        mode = 'command';
        awaitDo = true;
      } else if (text === 'do' && headerWords === 1) {
        mode = 'command';
        const loop = stack.at(-1);
        if (loop !== undefined) loop.stage = 'body';
        need = true;
      } else if (OPERATORS.has(text)) return shape;
      else headerWords += 1;
      continue;
    }
    if (mode === 'caseSubject') {
      if (text === 'in') {
        mode = 'casePattern';
        patternStart = true;
      } else if (OPERATORS.has(text)) return shape;
      continue;
    }
    if (mode === 'casePattern') {
      // `)` di sini menutup pola, tanpa pasangan buka.
      if (patternStart && text === 'esac') {
        if (close('esac') === null) return shape;
        mode = 'command';
      } else if (text === ')') mode = 'command';
      else if (OPERATORS.has(text) && text !== '|' && !(text === '(' && patternStart)) return shape;
      patternStart = false;
      continue;
    }

    if (awaitDo && text !== 'do') return broken();
    if (text === '(') {
      joinNext = false;
      const [name] = words;
      if (functionBody) {
        functionBody = false;
        open({ end: ')', hidden: true });
        need = true;
      } else if (
        words.length === 1 &&
        FUNCTION_NAME.test(name ?? '') &&
        tokens[i + 1]?.text === ')'
      ) {
        words = [];
        functionBody = true;
        need = false;
        // Mendefinisikan fungsi tidak menjalankan badannya.
        count('state');
        i += 1;
      } else {
        // Subshell hanya sah di posisi perintah.
        if (words.length > 0 || afterClose) return broken();
        if (stack.length === 0) shape.operators = true;
        count('effect');
        open({ end: ')', hidden: true });
        need = true;
      }
      continue;
    }
    if (text === ')') {
      if (!flush()) return broken();
      const frame = functionBody ? null : close(')');
      if (frame === null) return shape;
      if (need) return broken();
      joinNext = false;
      if (frame.resume !== undefined) {
        ({ words, mode, afterClose } = frame.resume);
        if (words.length > 0) {
          words[words.length - 1] += '_';
          joinNext = true;
        }
      } else afterClose = true;
      continue;
    }
    if (OPERATORS.has(text)) {
      if (functionBody) return shape;
      // `;;` boleh menutup cabang `case` yang kosong; operator lain harus didahului perintah.
      const preceded = words.length > 0 || afterClose;
      if (need || (!preceded && text !== ';;')) return broken();
      if (!flush()) return broken();
      joinNext = false;
      afterClose = false;
      need = text === '&&' || text === '||' || text === '|';
      if (stack.length === 0) shape.operators = true;
      if (text === ';;') {
        if (stack.at(-1)?.end !== 'esac') return shape;
        mode = 'casePattern';
        patternStart = true;
      }
      continue;
    }

    if (joinNext && glued) {
      words[words.length - 1] += text;
      continue;
    }
    joinNext = false;
    if (words.length > 0) {
      words.push(text);
      continue;
    }
    // Posisi perintah: di sini kata cadangan berlaku (juga bila pengalihan menempel, mis. `fi>>log`).
    const keyword = text.replace(/[<>].*$/, '');
    const block = stack.at(-1);
    if (functionBody) {
      if (text !== '{') return shape;
      functionBody = false;
      open({ end: '}', hidden: true });
      need = true;
    } else if (keyword === '}' || keyword === 'fi' || keyword === 'done' || keyword === 'esac') {
      const frame = close(keyword);
      if (frame === null) return shape;
      // Badan kosong, atau `if`/perulangan yang belum sampai ke `then`/`do`.
      if (need || frame.stage === 'condition') return broken();
      afterClose = true;
      // Pengalihan yang menempel pada penutup (`fi>>log`, `}> f`) dibaca sebagai pengalihan, bukan perintah.
      if (text !== keyword) words.push(text.slice(keyword.length));
    } else if (text === 'then' || text === 'else' || text === 'elif') {
      const expected = text === 'then' ? 'condition' : 'body';
      if (need || block?.end !== 'fi' || block.stage !== expected) return broken();
      block.stage = text === 'then' ? 'body' : text === 'else' ? 'else' : 'condition';
      afterClose = false;
      need = true;
    } else if (text === 'do') {
      if (need || block?.end !== 'done' || block.stage !== 'condition') return broken();
      block.stage = 'body';
      awaitDo = false;
      afterClose = false;
      need = true;
    } else if (text === '!') {
      if (afterClose) return broken();
      need = true;
    } else if (['{', 'if', 'while', 'until', 'for', 'case'].includes(text)) {
      if (afterClose) return broken();
      if (text !== '{') count('effect');
      need = text !== 'for' && text !== 'case';
      if (text === '{') open({ end: '}', hidden: false });
      else if (text === 'if') open({ end: 'fi', hidden: false, stage: 'condition' });
      else if (text === 'case') {
        open({ end: 'esac', hidden: false });
        mode = 'caseSubject';
      } else {
        open({ end: 'done', hidden: false, stage: 'condition' });
        if (text === 'for') {
          mode = 'forHeader';
          headerWords = 0;
        }
      }
    } else {
      words.push(text);
      need = false;
    }
  }
  if (!flush()) return broken();
  // Di dalam blok yang belum ditutup, kurangnya perintah dilaporkan sebagai blok tak selesai.
  if (need && stack.length === 0) return broken();
  shape.balanced = stack.length === 0 && !functionBody;
  shape.stateOnly = state && !effect;
  return shape;
}
