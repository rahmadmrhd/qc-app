// Pembaca bentuk satu baris shell (BusyBox ash) untuk pemeriksaan skrip inject (`countrylock-inject-lines`): apakah
// semua kurung, grup, blok, `case`, dan substitusi tertutup di baris itu, dan perintah apa yang ada di dalamnya. Masukan
// = baris yang isi kutip, karakter ter-escape, dan komentarnya sudah disamarkan. Bukan penafsir shell. Murni, dan
// tanpa rekursi agar sarang yang sangat dalam tidak menghabiskan stack.

export interface ShellShape {
  /** Semua kurung, grup, blok, `case`, fungsi, `$(`, dan backtick tertutup di baris ini. */
  balanced: boolean;
  /** Jumlah perintah (sederhana atau majemuk) di luar subshell, substitusi, dan badan fungsi. */
  commands: number;
  /** Kata perintah pertama bila ia perintah sederhana; substitusi menjadi bagian kata. */
  first: string[];
  /** Ada pemisah atau kurung di tingkat teratas. */
  operators: boolean;
  /** Ada perintah yang hanya mengubah keadaan shell. */
  state: boolean;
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

export const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const FUNCTION_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

function isStateCommand(words: readonly string[]): boolean {
  const [name] = words;
  return name === 'cd' || name === 'read' || words.every((word) => ASSIGNMENT.test(word));
}

type Mode = 'command' | 'forHeader' | 'caseSubject' | 'casePattern';

interface Frame {
  end: ')' | '}' | 'fi' | 'done' | 'esac';
  /** Isinya tidak dihitung sebagai perintah baris ini (subshell, substitusi, badan fungsi). */
  hidden: boolean;
  /** Substitusi: perintah luar yang dilanjutkan sesudah `)`. */
  resume?: { words: string[]; mode: Mode };
}

export function inspectShellLine(source: string): ShellShape {
  // `${...}` tanpa sarang dan pasangan backtick menjadi bagian kata; backtick tanpa pasangan = belum ditutup.
  const code = source.replace(/\$\{[^{}$]*\}/g, '_').replace(/`[^`]*`/g, '_');
  const shape: ShellShape = {
    balanced: false,
    commands: 0,
    first: [],
    operators: false,
    state: false,
  };
  if (code.includes('`')) return shape;

  const tokens = tokenize(code);
  const stack: Frame[] = [];
  let hidden = 0;
  let mode: Mode = 'command';
  let words: string[] = [];
  let headerWords = 0;
  let patternStart = false;
  let functionBody = false;
  let joinNext = false;

  const count = (state: boolean) => {
    if (hidden > 0) return;
    shape.commands += 1;
    if (state) shape.state = true;
  };
  const flush = () => {
    if (words.length === 0) return;
    if (hidden === 0 && shape.commands === 0) shape.first = words;
    count(isStateCommand(words));
    words = [];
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
    if (text === '(' && glued && tokens[i - 1]?.text.endsWith('$')) {
      open({ end: ')', hidden: true, resume: { words, mode } });
      words = [];
      mode = 'command';
      joinNext = false;
      continue;
    }
    if (mode === 'forHeader') {
      if (text === ';' || (text === 'do' && headerWords === 1)) mode = 'command';
      else if (OPERATORS.has(text)) return shape;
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

    if (text === '(') {
      joinNext = false;
      const [name] = words;
      if (functionBody) {
        functionBody = false;
        open({ end: ')', hidden: true });
      } else if (
        words.length === 1 &&
        FUNCTION_NAME.test(name ?? '') &&
        tokens[i + 1]?.text === ')'
      ) {
        words = [];
        functionBody = true;
        count(false);
        i += 1;
      } else {
        if (stack.length === 0) shape.operators = true;
        if (words.length === 0) {
          count(false);
          open({ end: ')', hidden: true });
        } else {
          open({ end: ')', hidden: true, resume: { words, mode } });
          words = [];
        }
      }
      continue;
    }
    if (text === ')') {
      flush();
      const frame = functionBody ? null : close(')');
      if (frame === null) return shape;
      joinNext = false;
      if (frame.resume !== undefined) {
        ({ words, mode } = frame.resume);
        if (words.length > 0) {
          words[words.length - 1] += '_';
          joinNext = true;
        }
      }
      continue;
    }
    if (OPERATORS.has(text)) {
      if (functionBody) return shape;
      flush();
      joinNext = false;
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
    if (functionBody) {
      if (text !== '{') return shape;
      functionBody = false;
      open({ end: '}', hidden: true });
    } else if (text === '{') {
      open({ end: '}', hidden: false });
    } else if (keyword === '}' || keyword === 'fi' || keyword === 'done' || keyword === 'esac') {
      if (close(keyword) === null) return shape;
    } else if (text === 'if') {
      count(false);
      open({ end: 'fi', hidden: false });
    } else if (text === 'while' || text === 'until') {
      count(false);
      open({ end: 'done', hidden: false });
    } else if (text === 'for') {
      count(false);
      open({ end: 'done', hidden: false });
      mode = 'forHeader';
      headerWords = 0;
    } else if (text === 'case') {
      count(false);
      open({ end: 'esac', hidden: false });
      mode = 'caseSubject';
    } else if (!['then', 'do', 'else', 'elif', '!'].includes(text)) {
      words.push(text);
    }
  }
  flush();
  shape.balanced = stack.length === 0 && !functionBody;
  return shape;
}
