// Templat teks sederhana: `{{variabel}}` diganti nilainya. Variabel yang tidak diberikan = GALAT (templat salah ketik
// tidak boleh menghasilkan berkas berisi "{{...}}"). Hanya `{{identifier}}` yang dianggap variabel, jadi `style={{ width: 1 }}`
// di JSX dibiarkan apa adanya. Untuk menulis `{{identifier}}` harfiah, awali dengan backslash: `\{{identifier}}` menjadi
// `{{identifier}}`.

export class RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RenderError';
  }
}

const VARIABLE = /(\\)?\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

export function render(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(VARIABLE, (match, escaped: string | undefined, name: string) => {
    // `\{{x}}` -> `{{x}}` harfiah (backslash dibuang, isi tidak diganti).
    if (escaped !== undefined) return match.slice(1);
    if (!Object.hasOwn(vars, name)) throw new RenderError(`Variabel templat "${name}" tidak diisi`);
    return vars[name] as string;
  });
}

/** Nama variabel yang dipakai templat (tanpa yang di-escape), untuk tes templat. */
export function templateVariables(template: string): string[] {
  const names = new Set<string>();
  for (const match of template.matchAll(VARIABLE)) {
    if (match[1] === undefined && match[2] !== undefined) names.add(match[2]);
  }
  return [...names].sort();
}
