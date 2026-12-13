# Pembantu CLI `bun run qc` (scripts/cli/lib)

Dokumen ini ringkasan kontrak untuk yang menulis perintah baru (`make:*`, `desktop:dev`, dst.). Sumber kebenaran tetap
kodenya; bila ada beda, kodenya yang benar dan dokumen ini yang diperbaiki.

## Menambah perintah

1. Buat `scripts/cli/commands/<nama>.ts`. Nama berkas = nama perintah dengan `:` diganti `-` (`make:module` -> `make-module.ts`).
2. Ekspor default satu objek `Command` (`lib/types.ts`): `name`, `summary` (satu baris), `usage` (diawali `bun run qc `),
   `options`, `examples`, dan `run(ctx)`.
3. Selesai: `registry.ts` menemukannya otomatis. Jangan mengubah registry, jangan menaruh berkas bantu di `commands/`
   (taruh di `lib/`), dan jangan mengimpor perintah lain kecuali `list` (lihat `help.ts`).
4. Tulis tes di `scripts/cli/*.test.ts` (ikut `bun run test` lewat `scripts/test-scripts.ts`). Pakai `lib/testing.ts`.

Kode keluar: `run` mengembalikan 0 untuk sukses. Salah pakai (argumen atau opsi salah) = `throw new UsageError(pesan)` (kode 2,
`main` mencetak baris pemakaian). Prasyarat tak terpenuhi atau pekerjaan gagal = `throw new CliError(pesan, [petunjuk...])`
(kode 1, petunjuk dicetak di bawah pesan). Galat lain dicetak sebagai "Galat tak terduga" (kode 1; `QC_DEBUG=1` menampilkan
stack).

## `Context` (parameter `run`)

Semua efek samping lewat `ctx`, bukan lewat modul global, supaya perintah dapat diuji tanpa Docker, DB, atau disk.

| Anggota | Fungsi |
|---|---|
| `ctx.root` | Akar repositori (absolut). |
| `ctx.args` | `positionals`, `flag(nama)`, `string(nama)`, `list(nama)`. Opsi yang tidak dideklarasikan di `options` melempar galat programmer. |
| `ctx.out` | `line`, `heading`, `step`, `success`, `warn`, `error` (stderr), `dim`. Warna hanya bila TTY dan `NO_COLOR` kosong. |
| `ctx.fs` | `exists`, `readFile`, `writeFile`, `mkdirp`, `readDir`. Jalur ABSOLUT. Untuk menulis berkas pakai `Plan` (di bawah), bukan `writeFile` langsung. |
| `ctx.exec` | `run(argv[], { cwd, env, inherit })`: program luar TANPA shell. `notFound: true` bila programnya tidak ada. |
| `ctx.db` | `open(target)` -> sesi dengan `query`, `exec`, `close` (mysql2 lewat server/). |
| `ctx.net`, `ctx.prompt` | `canConnect(host, port, ms)`; `secret(pertanyaan)` (hanya TTY). |
| `ctx.env`, `ctx.now()`, `ctx.sleep()`, `ctx.random(bytes)`, `ctx.isTTY` | Lingkungan, jam, dan acak yang dapat disuntik tes. Pakai `ctx.now()`, jangan `new Date()`. |
| `ctx.commands` | Semua perintah terdaftar (untuk `list` dan `help`). |

## Helper

- `lib/args.ts`: `parseArgs(argv, specs)` (`--flag`, `--flag=nilai`, `--flag nilai`, `-m nilai`, opsi berulang bertipe `string[]`,
  `--` mengakhiri opsi; opsi tak dikenal DITOLAK) dan `DRY_RUN_OPTION` yang dipakai bersama semua generator.
- `lib/names.ts`: `parseName(raw, label, maxLength?)` memvalidasi nama ketikan pengguna dengan regex ketat (huruf, angka, `-`, `_`;
  diawali huruf; menolak `..`, `/`, `\`, spasi, titik, dan nama cadangan Windows seperti `con`) lalu mengembalikan `Name`
  `{ words, kebab, snake, camel, pascal }`. Nama yang akan menjadi nama berkas atau identifier WAJIB lewat sini.
- `lib/files.ts`: `createPlan(ctx.fs, ctx.root, dryRun)` mengembalikan `Plan`:
  - `plan.create(rel, isi)`: berkas BARU; `apply()` gagal tanpa menulis apa pun bila sudah ada (generator tidak pernah menimpa).
  - `plan.insert(rel, { anchor, position, snippet, manual })`: menyisipkan di titik sambung yang cocok TEPAT satu kali, idempoten
    (dilewati bila cuplikan sudah ada sebagai baris utuh, bukan sekadar potongan baris lain), dan gagal-aman: bila berkas atau
    titik sambung tidak ditemukan atau ganda, hasilnya langkah manual (bukan galat, bukan sisipan sembarangan). Beberapa sisipan
    ke berkas yang sama berantai. Akhir baris berkas tujuan (LF atau CRLF) dipertahankan.
  - `plan.note(teks)`: langkah manual tambahan. `plan.overwrite(...)` hanya untuk `env:init --force` (dengan cadangan `.bak`).
  - `plan.apply()` memeriksa SEMUA prasyarat dulu, baru menulis (kecuali `dryRun`), jadi penolakan saat pemeriksaan tidak menulis
    apa pun. Fase tulisnya bukan transaksi: bila satu tulisan gagal di tengah (mis. berkas dikunci editor atau antivirus), isi
    lama berkas yang disisipi atau ditimpa dikembalikan sebisanya, berkas baru yang sudah dibuat dibiarkan, dan galatnya
    mendaftar semuanya untuk dibersihkan manual. Kembaliannya `PlanResult`; cetak dengan `printPlan(ctx.out, result)`.
  - `resolveInside(root, rel)` menolak jalur absolut, byte NUL, dan `..` yang keluar dari akar; semua jalur `Plan` lewat ini.
- `lib/render.ts`: `render(templat, vars)` mengganti `{{variabel}}`; variabel yang tidak diisi = galat (templat salah ketik tidak
  boleh menghasilkan berkas berisi `{{...}}`). Hanya `{{identifier}}` yang dianggap variabel, jadi `style={{ width: 1 }}` di JSX
  aman; untuk menulis `{{nama}}` harfiah awali dengan backslash. `templateVariables(templat)` untuk tes templat.
- `lib/project.ts`: `PATHS` (letak berkas penting), `listModules(fs, root)` (modul web dan server yang ada), `changelogDir(komponen)`.
- `lib/exec.ts`, `lib/net.ts`, `lib/prompt.ts`, `lib/output.ts`: implementasi nyata untuk `Context` (`realExec`, `realNet`, `realPrompt`,
  `processOutput`). Perintah tidak memanggilnya langsung.
- `lib/local-db.ts`, `lib/docker.ts`, `lib/db.ts`, `lib/db-checks.ts`, `lib/env-files.ts`: kontrak dan pembantu DB lokal
  (compose, kredensial lokal, pemeriksaan MariaDB, pembacaan `server/.env`). Dipakai perintah `db:*`, `doctor`, `env:init`.

## Aturan

- Jangan memakai shell: argumen program luar selalu array (`ctx.exec.run(['docker', 'compose', ...])`).
- Jangan mencetak rahasia (kata sandi, token, `SESSION_SECRET`) ke keluaran atau galat. Pesan galat menyebut NAMA variabel, bukan nilainya.
- Generator hanya membuat berkas baru, punya `--dry-run` (`DRY_RUN_OPTION`), dan mencetak langkah manual untuk apa pun yang tidak
  aman diotomatiskan.
- Validasi nama dan jalur SEBELUM menyentuh disk.

## Tes

`lib/testing.ts` (bukan perintah, tidak dimuat saat runtime): `memoryFs(files)`, `fakeExec(respons)` (kunci = `argv.join(' ')`),
`fakeDb({ onOpen, onQuery, onExec })`, `fakeNet`, `fakePrompt`, dan `testContext(command, argv, overrides)` yang membuat `Context`
dengan jam tetap `2026-12-03T14:15:30Z`, berkas kosong, dan semua program luar sukses. `at('jalur/relatif')` memberi jalur absolut
di bawah `TEST_ROOT`.

```ts
const t = testContext(command, ['--dry-run'], { fs: memoryFs({ [at('server/x.txt')]: 'isi' }) });
expect(await command.run(t.ctx)).toBe(0);
expect(t.stdout()).toContain('dibuat');
```
