import { describe, expect, test } from 'bun:test';
import {
  CL_FOLDERS_MAX,
  CL_FOLDERS_MESSAGE,
  CL_NAME_MESSAGE,
  CL_SETTINGS_FOLDER_MESSAGE,
  CL_TEXT_MAX_BYTES,
  type ClArea,
  type ClFileRole,
} from '@shared/countrylock-bundle';
import type {
  ClBatchOperation,
  ClOperation,
  ClOperationTarget,
} from '@shared/countrylock-operations';
import {
  batchToken,
  type ClBatchPlan,
  type ClPlan,
  type ClPlanState,
  planClBatch,
  planClOperation,
  planToken,
} from './operation-plan';

type PlanFile = ClPlanState['files'][number];

const file = (
  id: string,
  path: string,
  role: ClFileRole,
  text: string | null = 'isi',
): PlanFile => ({
  id,
  path,
  role,
  kind: text === null ? 'binary' : 'text',
  headRev: 1,
  sha256: `isi-${id}`,
  text,
});
const script = (id: string, path: string, text = 'isi') => file(id, path, 'script', text);
const router = (id: string, path: string, text: string | null = null) =>
  file(id, path, 'router', text);
const settings = file('set', 'settings.json', 'settings', '{}');
const folder = (id: string, area: ClArea, path: string) => ({ id, area, path });
const firmware = (id: string, label: string, scriptPath: string | null) => ({
  id,
  label,
  scriptPath,
  updatedAt: '2026-12-04T00:00:00.000Z',
});
const state = (
  files: PlanFile[],
  folders: ClPlanState['folders'] = [],
  firmwares: ClPlanState['firmwares'] = [],
): ClPlanState => ({ files, folders, firmwares });

const aFile = (id: string): ClOperationTarget => ({ kind: 'file', id });
const aFolder = (area: ClArea, path: string): ClOperationTarget => ({ kind: 'folder', area, path });
type Move = Extract<ClOperation, { type: 'move' }>;
const move = (
  target: ClOperationTarget,
  toArea: ClArea,
  toPath: string,
  extra: Partial<Move> = {},
): ClOperation => ({ type: 'move', target, toArea, toPath, ...extra });
const remove = (target: ClOperationTarget): ClOperation => ({ type: 'delete', target });

const VARIABLE_WARNING = 'Jalur yang disusun skrip lewat variabel tidak dapat dideteksi.';

/** Semua daftar perubahan kosong (dipakai saat ada penghalang atau bentrok belum dipilih). */
function expectNoChanges(plan: ClPlan | ClBatchPlan): void {
  expect({
    moves: plan.preview.moves,
    removed: plan.preview.removed,
    overwritten: plan.preview.overwritten,
    scripts: plan.preview.scripts,
    firmwares: plan.preview.firmwares,
    routerWork: plan.preview.routerWork,
    warnings: plan.preview.warnings,
    fileUpdates: plan.fileUpdates,
    fileRemovals: plan.fileRemovals,
    rewrites: plan.rewrites,
    firmwareUpdates: plan.firmwareUpdates,
    folderRemovals: plan.folderRemovals,
    folderMoves: plan.folderMoves,
    folderCreates: plan.folderCreates,
  }).toEqual({
    moves: [],
    removed: [],
    overwritten: [],
    scripts: [],
    firmwares: [],
    routerWork: [],
    warnings: [],
    fileUpdates: [],
    fileRemovals: [],
    rewrites: [],
    firmwareUpdates: [],
    folderRemovals: [],
    folderMoves: [],
    folderCreates: [],
  });
}

const creates = (plan: ClPlan) => plan.folderCreates.map((f) => `${f.area}:${f.path}`).sort();
const moves = (plan: ClPlan) => plan.folderMoves.map((f) => `${f.id}:${f.area}:${f.path}`).sort();
const updates = (plan: ClPlan) => plan.fileUpdates.map((f) => `${f.id}:${f.role}:${f.path}`).sort();

describe('rename dan pindah berkas', () => {
  test('rename berkas router: pindah, baris skrip, revisi, dan pekerjaan router', () => {
    const plan = planClOperation(
      state([
        router('r1', 'a.npk'),
        script('s1', 'mikrotik/AC.rsc', ':put 1\n/tool fetch src-path=/temp/a.npk'),
        script('s2', 'lain.rsc', 'tanpa rujukan'),
      ]),
      move(aFile('r1'), 'router', 'MT/b.npk'),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(plan.preview.unresolved).toBe(0);
    expect(plan.preview.moves).toEqual([
      { fileId: 'r1', from: 'a.npk', fromArea: 'router', to: 'MT/b.npk', toArea: 'router' },
    ]);
    expect(plan.preview.scripts).toEqual([
      {
        path: 'mikrotik/AC.rsc',
        lines: [
          {
            line: 2,
            before: '/tool fetch src-path=/temp/a.npk',
            after: '/tool fetch src-path=/temp/MT/b.npk',
          },
        ],
      },
    ]);
    expect(plan.preview.routerWork).toEqual([{ kind: 'moved', from: 'a.npk', path: 'MT/b.npk' }]);
    expect(plan.preview.warnings).toEqual([VARIABLE_WARNING]);
    expect(updates(plan)).toEqual(['r1:router:MT/b.npk']);
    expect(creates(plan)).toEqual(['router:MT']);
    expect(plan.rewrites).toHaveLength(1);
    expect(plan.rewrites[0]?.fileId).toBe('s1');
    expect(plan.rewrites[0]?.text).toBe(':put 1\n/tool fetch src-path=/temp/MT/b.npk');
    expect(plan.rewrites[0]?.message).toContain('/temp/a.npk → /temp/MT/b.npk');
    expect(plan.rewrites[0]?.message.length).toBeLessThanOrEqual(200);
  });

  test('pesan revisi dipotong sampai 200 karakter', () => {
    const names = Array.from({ length: 12 }, (_, i) => `berkas-yang-cukup-panjang-${i}.npk`);
    const plan = planClOperation(
      state(
        [
          ...names.map((name, i) => router(`r${i}`, `lama/${name}`)),
          script('s1', 'a.rsc', names.map((name) => `/temp/lama/${name}`).join('\n')),
        ],
        [folder('d1', 'router', 'lama')],
      ),
      move(aFolder('router', 'lama'), 'router', 'baru'),
    );
    expect(plan.preview.scripts[0]?.lines).toHaveLength(12);
    expect(plan.rewrites[0]?.message.length).toBeLessThanOrEqual(200);
    expect(plan.rewrites[0]?.message).toContain('/temp/lama/');
  });

  test('rename skrip: firmware mengikuti', () => {
    const plan = planClOperation(
      state(
        [script('s1', 'a.rsc')],
        [],
        [firmware('f1', 'AC', 'a.rsc'), firmware('f2', 'B', null)],
      ),
      move(aFile('s1'), 'computer', 'b.rsc'),
    );
    expect(plan.preview.firmwares).toEqual([{ id: 'f1', label: 'AC', from: 'a.rsc', to: 'b.rsc' }]);
    expect(plan.firmwareUpdates).toEqual([{ id: 'f1', scriptPath: 'b.rsc' }]);
    expect(updates(plan)).toEqual(['s1:script:b.rsc']);
    expect(plan.preview.routerWork).toEqual([]);
    expect(plan.preview.warnings).toEqual([]);
  });

  test('skrip Komputer ke Router jump: peran router, firmware dikosongkan dengan peringatan', () => {
    const plan = planClOperation(
      state([script('s1', 'a.rsc')], [], [firmware('f1', 'AC', 'a.rsc')]),
      move(aFile('s1'), 'router', 'a.rsc'),
    );
    expect(updates(plan)).toEqual(['s1:router:a.rsc']);
    expect(plan.preview.moves).toEqual([
      { fileId: 's1', from: 'a.rsc', fromArea: 'computer', to: 'a.rsc', toArea: 'router' },
    ]);
    expect(plan.firmwareUpdates).toEqual([{ id: 'f1', scriptPath: null }]);
    expect(plan.preview.firmwares).toEqual([{ id: 'f1', label: 'AC', from: 'a.rsc', to: null }]);
    expect(plan.preview.warnings).toEqual([
      'Skrip firmware AC dikosongkan karena a.rsc pindah ke Router jump',
    ]);
    expect(plan.preview.routerWork).toEqual([{ kind: 'added', path: 'a.rsc' }]);
  });

  test('teks Router jump ke Komputer: peran script, skrip perujuk diperingatkan tanpa penulisan ulang', () => {
    const plan = planClOperation(
      state([router('r1', 'r.cfg', 'x'), script('s1', 's.rsc', '/temp/r.cfg')]),
      move(aFile('r1'), 'computer', 'os/r.cfg'),
    );
    expect(updates(plan)).toEqual(['r1:script:os/r.cfg']);
    expect(plan.rewrites).toEqual([]);
    expect(plan.preview.scripts).toEqual([]);
    expect(plan.preview.warnings).toEqual([
      'Skrip s.rsc masih merujuk /temp/r.cfg; ubah manual',
      VARIABLE_WARNING,
    ]);
    expect(plan.preview.routerWork).toEqual([{ kind: 'removed', path: 'r.cfg' }]);
    expect(creates(plan)).toEqual(['computer:os']);
  });

  const BOM = String.fromCharCode(0xfeff);
  const HIDDEN = String.fromCharCode(0x200b);

  test('teks Router jump ber-BOM ke Komputer: revisi baru tanpa BOM dan disebut di pratinjau', () => {
    const plan = planClOperation(
      state(
        [router('r1', 'os/a.cfg', `${BOM}:put 1\n:put 2`), router('r2', 'os/b.cfg', ':put 3')],
        [folder('d1', 'router', 'os')],
      ),
      move(aFolder('router', 'os'), 'computer', 'mt'),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(updates(plan)).toEqual(['r1:script:mt/a.cfg', 'r2:script:mt/b.cfg']);
    expect(plan.rewrites).toEqual([
      { fileId: 'r1', text: ':put 1\n:put 2', message: 'BOM di awal dibuang' },
    ]);
    expect(plan.preview.scripts).toEqual([]);
    expect(plan.preview.warnings.filter((warning) => warning.includes('BOM'))).toEqual([
      'mt/a.cfg: BOM di awal dibuang',
    ]);
  });

  test('BOM teks Router jump dipertahankan selama berkasnya tetap di Router jump', () => {
    const plan = planClOperation(
      state([router('r1', 'a.cfg', `${BOM}:put 1${HIDDEN}`)]),
      move(aFile('r1'), 'router', 'b.cfg'),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(plan.rewrites).toEqual([]);
    expect(plan.preview.warnings.filter((warning) => warning.includes('BOM'))).toEqual([]);
  });

  test('teks Router jump ber-BOM sebesar batas teks tetap bisa menjadi skrip', () => {
    // BOM = 3 byte, jadi isi tepat pada batas.
    const text = `${BOM}${'a'.repeat(CL_TEXT_MAX_BYTES - 3)}`;
    const plan = planClOperation(
      state([router('r1', 'a.cfg', text)]),
      move(aFile('r1'), 'computer', 'a.cfg'),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(new TextEncoder().encode(plan.rewrites[0]?.text).length).toBe(CL_TEXT_MAX_BYTES - 3);
  });

  test('teks Router jump berkarakter tersembunyi ke Komputer: penghalang dengan jalur dan nomor baris', () => {
    const files = [
      router('r1', 'os/a.cfg', `${BOM}satu\ndua${HIDDEN}`),
      router('r2', 'os/b.cfg', `${HIDDEN}`),
      router('r3', 'os/c.cfg', 'bersih'),
    ];
    const plan = planClOperation(
      state(files, [folder('d1', 'router', 'os')]),
      move(aFolder('router', 'os'), 'computer', 'mt'),
    );
    expect(plan.preview.blockers).toEqual([
      'os/a.cfg: Baris 2 memuat karakter tersembunyi',
      'os/b.cfg: Baris 1 memuat karakter tersembunyi',
    ]);
    expectNoChanges(plan);
  });

  test('penghalang karakter tersembunyi sudah tampil selagi bentrok belum dipilih', () => {
    const plan = planClOperation(
      state([router('r1', 'a.cfg', `x${HIDDEN}`), script('s1', 'mt/a.cfg')]),
      move(aFile('r1'), 'computer', 'mt/a.cfg'),
    );
    expect(plan.preview.unresolved).toBe(1);
    expect(plan.preview.blockers).toEqual(['a.cfg: Baris 1 memuat karakter tersembunyi']);
  });

  test('biner Router jump ke Komputer: penghalang', () => {
    const plan = planClOperation(
      state([router('r1', 'r.npk')]),
      move(aFile('r1'), 'computer', 'os/r.npk'),
    );
    expect(plan.preview.blockers).toEqual(['r.npk: area Komputer hanya berisi teks']);
    expectNoChanges(plan);
  });

  test('folder induk tujuan mengikuti penulisan folder yang ada', () => {
    const plan = planClOperation(
      state([script('s1', 'a.rsc')], [folder('d1', 'computer', 'MIKROTIK')]),
      move(aFile('s1'), 'computer', 'mikrotik/baru/a.rsc'),
    );
    expect(updates(plan)).toEqual(['s1:script:MIKROTIK/baru/a.rsc']);
    expect(creates(plan)).toEqual(['computer:MIKROTIK/baru']);
  });

  test('rename berkas hanya huruf besar/kecil tidak dianggap bentrok dengan dirinya', () => {
    const plan = planClOperation(
      state([router('r1', 'a.npk'), script('s1', 's.rsc', '/temp/a.npk')]),
      move(aFile('r1'), 'router', 'A.npk'),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(plan.preview.clashes).toEqual([]);
    expect(updates(plan)).toEqual(['r1:router:A.npk']);
    expect(plan.rewrites[0]?.text).toBe('/temp/A.npk');
  });

  test('tujuan sama dengan jalur sekarang: tanpa perubahan, juga untuk nama lama yang melanggar', () => {
    const files = [script('s1', 'a b.rsc')];
    const plan = planClOperation(state(files), move(aFile('s1'), 'computer', 'a b.rsc'));
    expect(plan.preview.blockers).toEqual([]);
    expectNoChanges(plan);
  });

  test('target yang tak ada = NOT_FOUND', () => {
    expect(() => planClOperation(state([]), remove(aFile('x')))).toThrow('Berkas tidak ditemukan');
    expect(() =>
      planClOperation(state([script('s1', 'a.rsc')]), remove(aFolder('computer', 'tak-ada'))),
    ).toThrow('Folder tidak ditemukan');
    // Folder disimpan per area: nama yang ada di area lain bukan target.
    expect(() =>
      planClOperation(state([], [folder('d1', 'computer', 'os')]), remove(aFolder('router', 'os'))),
    ).toThrow('Folder tidak ditemukan');
  });
});

describe('folder', () => {
  const tree = () =>
    state(
      [router('r1', 'lama/a.npk'), router('r2', 'lama/sub/b.npk'), router('r3', 'lain.npk')],
      [
        folder('d1', 'router', 'lama'),
        folder('d2', 'router', 'lama/sub'),
        folder('d3', 'router', 'lama/kosong'),
        folder('d4', 'computer', 'lama'),
      ],
    );

  test('folder dengan subfolder kosong ikut pindah; folder area lain tidak', () => {
    const plan = planClOperation(tree(), move(aFolder('router', 'lama'), 'router', 'baru/isi'));
    expect(plan.preview.blockers).toEqual([]);
    expect(updates(plan)).toEqual(['r1:router:baru/isi/a.npk', 'r2:router:baru/isi/sub/b.npk']);
    expect(plan.folderRemovals).toEqual([]);
    expect(moves(plan)).toEqual([
      'd1:router:baru/isi',
      'd2:router:baru/isi/sub',
      'd3:router:baru/isi/kosong',
    ]);
    expect(creates(plan)).toEqual(['router:baru']);
  });

  test('folder ke dalam dirinya sendiri ditolak; ke jalur yang sama di area lain boleh', () => {
    const plan = planClOperation(tree(), move(aFolder('router', 'lama'), 'router', 'LAMA/dalam'));
    expect(plan.preview.blockers).toEqual(['Folder tidak dapat dipindah ke dalam dirinya sendiri']);
    expectNoChanges(plan);
    const across = planClOperation(
      state([script('s1', 'x/a.rsc')], [folder('d1', 'computer', 'x')]),
      move(aFolder('computer', 'x'), 'router', 'x/dalam'),
    );
    expect(across.preview.blockers).toEqual([]);
    expect(updates(across)).toEqual(['s1:router:x/dalam/a.rsc']);
  });

  test('satu isi yang terhalang menggagalkan semuanya', () => {
    const plan = planClOperation(
      state(
        [router('r1', 'x/a.npk'), router('r2', 'x/b.cfg', 'teks')],
        [folder('d1', 'router', 'x')],
      ),
      move(aFolder('router', 'x'), 'computer', 'x'),
    );
    expect(plan.preview.blockers).toEqual(['x/a.npk: area Komputer hanya berisi teks']);
    expectNoChanges(plan);
  });

  test('folder lama dapat diganti nama beserta isi dan subfolder bernama lama', () => {
    const plan = planClOperation(
      state(
        [script('s1', 'old dir/sub x/a b.rsc')],
        [folder('d1', 'computer', 'old dir'), folder('d2', 'computer', 'old dir/sub x')],
      ),
      move(aFolder('computer', 'old dir'), 'computer', 'baru'),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(updates(plan)).toEqual(['s1:script:baru/sub x/a b.rsc']);
    expect(moves(plan)).toEqual(['d1:computer:baru', 'd2:computer:baru/sub x']);
  });

  test('rename folder hanya huruf besar/kecil: berkas, folder, dan rujukan ikut', () => {
    const plan = planClOperation(
      state(
        [router('r1', 'mikrotik/ac/a.npk'), script('s1', 's.rsc', '/temp/mikrotik/ac/a.npk')],
        [folder('d1', 'router', 'mikrotik'), folder('d2', 'router', 'mikrotik/ac')],
      ),
      move(aFolder('router', 'mikrotik'), 'router', 'MIKROTIK'),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(plan.preview.folderClash).toBeNull();
    expect(plan.preview.clashes).toEqual([]);
    expect(updates(plan)).toEqual(['r1:router:MIKROTIK/ac/a.npk']);
    expect(plan.folderRemovals).toEqual([]);
    expect(moves(plan)).toEqual(['d1:router:MIKROTIK', 'd2:router:MIKROTIK/ac']);
    expect(creates(plan)).toEqual([]);
    expect(plan.rewrites[0]?.text).toBe('/temp/MIKROTIK/ac/a.npk');
    expect(plan.preview.routerWork).toEqual([
      { kind: 'moved', from: 'mikrotik/ac/a.npk', path: 'MIKROTIK/ac/a.npk' },
    ]);
  });

  test('skrip yang menyusun jalur dari variabel disebut dan teksnya tidak diubah', () => {
    const text = ':foreach f in=$list do={/file print file="/temp/MIKROTIK/$f"}\n/temp/MIKROTIK';
    const plan = planClOperation(
      state(
        [router('r1', 'MIKROTIK/a.npk'), script('s1', 's.rsc', text)],
        [folder('d1', 'router', 'MIKROTIK')],
      ),
      move(aFolder('router', 'MIKROTIK'), 'router', 'MT'),
    );
    expect(plan.rewrites).toEqual([]);
    expect(plan.preview.scripts).toEqual([]);
    expect(plan.preview.warnings).toEqual([
      VARIABLE_WARNING,
      'Periksa skrip s.rsc: memuat /temp/MIKROTIK/$f tanpa berkas yang cocok',
      'Periksa skrip s.rsc: memuat /temp/MIKROTIK tanpa berkas yang cocok',
    ]);
  });

  test.each([
    ['MIKROTIK/a.npk', ['MIKROTIK/$f', 'MIKROTIK/sub/$f', 'MIKROTIK/pre-$f']],
    ['akar.npk', ['$f', 'pre-$f.npk']],
  ])('rujukan ber-$ yang disebut hanya yang berawalan folder %s', (path, expected) => {
    const refs = [
      'MIKROTIK/$f',
      'MIKROTIK/sub/$f',
      'MIKROTIK/pre-$f',
      'lain/$f',
      '$f',
      'pre-$f.npk',
    ];
    const plan = planClOperation(
      state([
        router('r1', path),
        script('s1', 's.rsc', refs.map((ref) => `/temp/${ref}`).join(' ')),
      ]),
      remove(aFile('r1')),
    );
    expect(plan.preview.warnings).toEqual([
      VARIABLE_WARNING,
      ...expected.map((ref) => `Periksa skrip s.rsc: memuat /temp/${ref} tanpa berkas yang cocok`),
    ]);
  });

  test('hapus folder: berkas dihapus, subfolder hilang, firmware dikosongkan', () => {
    const plan = planClOperation(
      state(
        [script('s1', 'os/a.rsc'), script('s2', 'os/sub/b.rsc'), script('s3', 'c.rsc')],
        [folder('d1', 'computer', 'os'), folder('d2', 'computer', 'os/sub')],
        [firmware('f1', 'AC', 'os/sub/b.rsc'), firmware('f2', 'XR', 'c.rsc')],
      ),
      remove(aFolder('computer', 'os')),
    );
    expect(plan.preview.removed).toEqual([
      { fileId: 's1', path: 'os/a.rsc', area: 'computer' },
      { fileId: 's2', path: 'os/sub/b.rsc', area: 'computer' },
    ]);
    expect(plan.fileRemovals).toEqual(['s1', 's2']);
    expect([...plan.folderRemovals].sort()).toEqual(['d1', 'd2']);
    expect(plan.folderCreates).toEqual([]);
    expect(plan.firmwareUpdates).toEqual([{ id: 'f1', scriptPath: null }]);
    expect(plan.preview.warnings).toEqual(['Skrip firmware AC dikosongkan']);
    expect(plan.preview.routerWork).toEqual([]);
  });

  test('hapus folder router: skrip perujuk diperingatkan dan tidak diubah', () => {
    const plan = planClOperation(
      state(
        [router('r1', 'fw/a.npk'), script('s1', 's.rsc', '/temp/fw/a.npk')],
        [folder('d1', 'router', 'fw')],
      ),
      remove(aFolder('router', 'fw')),
    );
    expect(plan.rewrites).toEqual([]);
    expect(plan.preview.warnings).toEqual([
      'Skrip s.rsc merujuk /temp/fw/a.npk yang akan dihapus',
      VARIABLE_WARNING,
    ]);
    expect(plan.preview.routerWork).toEqual([{ kind: 'removed', path: 'fw/a.npk' }]);
  });

  test('hapus folder kosong tanpa baris berkas', () => {
    const plan = planClOperation(
      state([], [folder('d1', 'router', 'kosong')]),
      remove(aFolder('router', 'kosong')),
    );
    expect(plan.folderRemovals).toEqual(['d1']);
    expect(plan.preview.warnings).toEqual([]);
  });

  test('folder baru dari pemilih pohon ikut dibuat, mengikuti penulisan folder yang ada', () => {
    const plan = planClOperation(
      state([script('s1', 'a.rsc')], [folder('d1', 'computer', 'OS')]),
      move(aFile('s1'), 'computer', 'os/baru/a.rsc', {
        createFolders: [
          { area: 'computer', path: 'os/baru' },
          { area: 'router', path: 'lain/dalam' },
        ],
      }),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(updates(plan)).toEqual(['s1:script:OS/baru/a.rsc']);
    expect(creates(plan)).toEqual(['computer:OS/baru']);
  });

  test.each([
    ['c d', CL_NAME_MESSAGE],
    ['x.rsc', 'Jalur bentrok dengan berkas atau folder lain'],
    ['settings.json', CL_SETTINGS_FOLDER_MESSAGE],
  ])('folder baru di jalur tujuan yang tak boleh dibuat (%s) = penghalang', (path, message) => {
    const plan = planClOperation(
      state([script('s1', 'a.rsc'), script('s2', 'x.rsc')]),
      move(aFile('s1'), 'computer', `${path}/b.rsc`, {
        createFolders: [{ area: 'computer', path }],
      }),
    );
    expect(plan.preview.blockers).toContain(`${path}: ${message}`);
    expectNoChanges(plan);
  });
});

describe('bagian nama yang diperiksa (spek §5.2)', () => {
  const legacy = () =>
    state(
      [script('s1', 'my dir/a b.rsc'), script('s2', 'c.rsc')],
      [folder('d1', 'computer', 'my dir')],
    );

  test.each([
    ['rename di dalam folder lama', 's1', 'my dir/baru.rsc'],
    ['pindah keluar folder lama tanpa ganti nama', 's1', 'bersih/a b.rsc'],
    ['pindah ke folder lama yang sudah ada', 's2', 'my dir/c.rsc'],
  ])('%s diizinkan', (_name, id, toPath) => {
    const plan = planClOperation(legacy(), move(aFile(id), 'computer', toPath));
    expect(plan.preview.blockers).toEqual([]);
    expect(updates(plan)).toEqual([`${id}:script:${toPath}`]);
  });

  test.each([
    ['nama baru yang melanggar', 's1', 'my dir/c d.rsc'],
    ['folder baru yang melanggar', 's2', 'x y/c.rsc'],
    ['folder baru yang melanggar di dalam folder lama', 's2', 'my dir/x y/c.rsc'],
  ])('%s = penghalang', (_name, id, toPath) => {
    const plan = planClOperation(legacy(), move(aFile(id), 'computer', toPath));
    expect(plan.preview.blockers).toEqual([`${toPath}: ${CL_NAME_MESSAGE}`]);
    expectNoChanges(plan);
  });

  const acrossAreas = (more: ClPlanState['folders'] = []) =>
    state(
      [script('s1', 'lama b/a.rsc'), script('s2', 'a b.rsc')],
      [folder('d1', 'computer', 'lama b'), ...more],
    );

  test('pindah ke area lain: folder yang baru dibuat di sana diperiksa walau teks jalurnya sama', () => {
    const plan = planClOperation(acrossAreas(), move(aFile('s1'), 'router', 'lama b/a.rsc'));
    expect(plan.preview.blockers).toEqual([`lama b/a.rsc: ${CL_NAME_MESSAGE}`]);
    expectNoChanges(plan);
  });

  test('pindah ke area lain: folder yang sudah ada di tujuan dan nama berkas yang tetap tidak diperiksa ulang', () => {
    const existing = planClOperation(
      acrossAreas([folder('d2', 'router', 'lama b')]),
      move(aFile('s1'), 'router', 'lama b/a.rsc'),
    );
    expect(existing.preview.blockers).toEqual([]);
    const kept = planClOperation(acrossAreas(), move(aFile('s2'), 'router', 'a b.rsc'));
    expect(kept.preview.blockers).toEqual([]);
    expect(updates(kept)).toEqual(['s2:router:a b.rsc']);
  });

  const legacyTree = (more: ClPlanState['folders'] = []) =>
    state(
      [router('r1', 'os x/dalam y/a b.cfg', 'isi')],
      [folder('d1', 'router', 'os x'), folder('d2', 'router', 'os x/dalam y'), ...more],
    );

  test('pindah folder ke area lain: folder sasaran dan subfoldernya diperiksa', () => {
    const plan = planClOperation(legacyTree(), move(aFolder('router', 'os x'), 'computer', 'os x'));
    expect([...plan.preview.blockers].sort()).toEqual(
      [
        `os x: ${CL_NAME_MESSAGE}`,
        `os x/dalam y: ${CL_NAME_MESSAGE}`,
        `os x/dalam y/a b.cfg: ${CL_NAME_MESSAGE}`,
      ].sort(),
    );
    expectNoChanges(plan);
  });

  test('pindah folder ke area lain dengan nama baru yang sah: subfolder lama tetap diperiksa', () => {
    const plan = planClOperation(
      legacyTree(),
      move(aFolder('router', 'os x'), 'computer', 'bersih'),
    );
    expect(plan.preview.blockers).toContain(`bersih/dalam y: ${CL_NAME_MESSAGE}`);
    expectNoChanges(plan);
  });

  test('pindah folder ke area lain yang foldernya sudah ada (digabung) tidak diperiksa ulang', () => {
    const plan = planClOperation(
      legacyTree([folder('c1', 'computer', 'os x'), folder('c2', 'computer', 'os x/dalam y')]),
      move(aFolder('router', 'os x'), 'computer', 'os x', { onFolderClash: 'merge' }),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(updates(plan)).toEqual(['r1:script:os x/dalam y/a b.cfg']);
  });

  test('rename folder menjadi nama yang melanggar = penghalang', () => {
    const plan = planClOperation(legacy(), move(aFolder('computer', 'my dir'), 'computer', 'x y'));
    expect(plan.preview.blockers).toContain(`x y: ${CL_NAME_MESSAGE}`);
    expectNoChanges(plan);
  });

  test('panjang jalur tetap diperiksa seluruhnya', () => {
    const plan = planClOperation(
      state([script('s1', `${'n'.repeat(190)}.rsc`)]),
      move(aFile('s1'), 'computer', `folder-panjang/${'n'.repeat(190)}.rsc`),
    );
    expect(plan.preview.blockers).toHaveLength(1);
    expect(plan.preview.blockers[0]).toContain('maksimal 200 karakter');
  });
});

describe('batas folder (spek §7.1)', () => {
  const full = (extra: PlanFile[] = [], count = CL_FOLDERS_MAX) =>
    state(
      [script('s1', 'a.rsc'), script('g1', 'g/b.rsc'), ...extra],
      Array.from({ length: count }, (_, index) => folder(`d${index}`, 'computer', `f${index}`)),
    );

  test.each([
    ['pindah ke folder baru', move(aFile('s1'), 'computer', 'baru/a.rsc')],
    [
      'folder baru dari pemilih pohon',
      move(aFile('s1'), 'computer', 'q/a.rsc', {
        createFolders: [{ area: 'computer', path: 'q' }],
      }),
    ],
    [
      'folder induk tersirat yang diminta tanpa perpindahan',
      move(aFile('g1'), 'computer', 'g/b.rsc', {
        createFolders: [{ area: 'computer', path: 'g' }],
      }),
    ],
    ['rename folder ke tempat berinduk baru', move(aFolder('computer', 'f0'), 'computer', 'x/f0')],
  ])('%s melewati batas = penghalang', (_name, operation) => {
    const plan = planClOperation(full(), operation);
    expect(plan.preview.blockers).toEqual([CL_FOLDERS_MESSAGE]);
    expectNoChanges(plan);
  });

  test('operasi yang tak menambah folder tetap boleh, juga di atas batas', () => {
    for (const count of [CL_FOLDERS_MAX, CL_FOLDERS_MAX + 5]) {
      for (const operation of [
        move(aFolder('computer', 'f0'), 'computer', 'lain'),
        move(aFile('s1'), 'computer', 'f1/a.rsc'),
        remove(aFolder('computer', 'f2')),
      ]) {
        expect(planClOperation(full([], count), operation).preview.blockers).toEqual([]);
      }
    }
  });
});

describe('penghalang nama', () => {
  test('folder baru yang jalurnya berkas = penghalang, juga tanpa perpindahan', () => {
    for (const path of ['x.rsc', 'x.rsc/dalam']) {
      // Berkas lama: `x.rsc` berkas sekaligus awalan jalur berkas lain.
      const files = [script('s1', `${path}/a.rsc`), script('s2', 'x.rsc')];
      const plan = planClOperation(
        state(files),
        move(aFile('s1'), 'computer', `${path}/a.rsc`, {
          createFolders: [{ area: 'computer', path }],
        }),
      );
      expect(plan.preview.blockers).toEqual([
        `${path}: Jalur bentrok dengan berkas atau folder lain`,
      ]);
      expectNoChanges(plan);
    }
  });

  test('settings.json tak dapat dipindah atau dihapus', () => {
    for (const operation of [move(aFile('set'), 'computer', 'lain.json'), remove(aFile('set'))]) {
      const plan = planClOperation(state([settings]), operation);
      expect(plan.preview.blockers).toEqual([
        'settings.json tidak dapat dipindah, diganti nama, atau dihapus',
      ]);
      expectNoChanges(plan);
    }
  });

  test('rename menjadi nama terlarang atau tak sah = penghalang', () => {
    const files = [router('r1', 'a.npk')];
    expect(
      planClOperation(state(files), move(aFile('r1'), 'router', 'a.png')).preview.blockers,
    ).toEqual(['a.png ditolak: berkas gambar .png']);
    expect(
      planClOperation(state(files), move(aFile('r1'), 'router', 'a b.npk')).preview.blockers,
    ).toEqual([`a b.npk: ${CL_NAME_MESSAGE}`]);
    expect(
      planClOperation(state(files), move(aFile('r1'), 'router', '../a.npk')).preview.blockers[0],
    ).toStartWith('../a.npk: ');
  });

  test('pindah tanpa ganti nama atas berkas lama bernama terlarang diizinkan', () => {
    const plan = planClOperation(
      state([router('r1', 'logo.png')]),
      move(aFile('r1'), 'router', 'hotspot/logo.png'),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(updates(plan)).toEqual(['r1:router:hotspot/logo.png']);
  });

  test('tujuan settings.json tanpa dokumen pengaturan, atau di bawahnya, = penghalang', () => {
    const files = [script('s1', 'a.rsc')];
    for (const toPath of ['settings.json', 'Settings.JSON', 'settings.json/a.rsc']) {
      expect(
        planClOperation(state(files), move(aFile('s1'), 'computer', toPath)).preview.blockers,
      ).toEqual([`${toPath}: ${CL_SETTINGS_FOLDER_MESSAGE}`]);
    }
    expect(
      planClOperation(
        state(files, [folder('d1', 'computer', 'os')]),
        move(aFolder('computer', 'os'), 'computer', 'settings.json'),
      ).preview.blockers,
    ).toEqual([`settings.json: ${CL_SETTINGS_FOLDER_MESSAGE}`]);
  });

  test('induk tujuan yang ternyata berkas = penghalang', () => {
    const plan = planClOperation(
      state([script('s1', 'a.rsc'), router('r1', 'b.npk')]),
      move(aFile('s1'), 'computer', 'B.npk/a.rsc'),
    );
    expect(plan.preview.blockers).toEqual([
      'B.npk/a.rsc: Jalur bentrok dengan berkas atau folder lain',
    ]);
    expectNoChanges(plan);
  });

  test('skrip melebihi 200 KB setelah rujukannya diubah = penghalang', () => {
    const ref = '\n/temp/a';
    const text = 'x'.repeat(CL_TEXT_MAX_BYTES - ref.length) + ref;
    const plan = planClOperation(
      state([router('r1', 'a'), script('s1', 's.rsc', text)]),
      move(aFile('r1'), 'router', 'lebih-panjang'),
    );
    expect(plan.preview.blockers).toEqual([
      's.rsc: skrip melebihi 200 KB setelah rujukannya diubah',
    ]);
    expectNoChanges(plan);
  });
});

describe('bentrok berkas', () => {
  const files = () => [
    settings,
    router('r1', 'a.cfg', 'teks'),
    router('r2', 'b.cfg', 'teks'),
    router('bin', 'c.npk'),
    script('s1', 'os/skrip.rsc'),
  ];
  const folders = () => [folder('d1', 'computer', 'os'), folder('d2', 'router', 'kosong')];

  test.each([
    ['r1', 'router', 'B.cfg', true, ''],
    ['r1', 'router', 'os/skrip.rsc', false, 'Nama sudah dipakai di area Komputer'],
    ['r1', 'router', 'Kosong', false, 'Ada folder bernama sama'],
    ['r1', 'router', 'os', false, 'Ada folder bernama sama'],
    ['r1', 'router', 'settings.json', false, 'settings.json tidak dapat ditimpa'],
    ['bin', 'router', 'a.cfg', false, 'Berkas teks tidak bisa ditimpa biner'],
    ['s1', 'computer', 'a.cfg', false, 'Nama sudah dipakai di area Router jump'],
  ] as const)('%s ke %s %s: bentrok (Timpa %p) %s', (id, area, toPath, canOverwrite, reason) => {
    const plan = planClOperation(state(files(), folders()), move(aFile(id), area, toPath));
    expect(plan.preview.clashes).toHaveLength(1);
    expect(plan.preview.clashes[0]).toMatchObject({
      fileId: id,
      canOverwrite,
      reason,
      choice: null,
      renamedTo: null,
    });
    expect(plan.preview.unresolved).toBe(1);
    expect(plan.preview.blockers).toEqual([]);
    expectNoChanges(plan);
  });

  test('Timpa yang dilarang menjadi penghalang', () => {
    const plan = planClOperation(
      state(files(), folders()),
      move(aFile('bin'), 'router', 'a.cfg', { onFileClash: { bin: 'overwrite' } }),
    );
    expect(plan.preview.blockers).toEqual(['a.cfg: Berkas teks tidak bisa ditimpa biner']);
    expect(plan.preview.clashes[0]?.choice).toBeNull();
    expect(plan.preview.unresolved).toBe(1);
    expectNoChanges(plan);
  });

  test('folder baru di luar jalur tujuan tidak memengaruhi Nama otomatis', () => {
    const plan = planClOperation(
      state(files(), folders()),
      move(aFile('r1'), 'router', 'b.cfg', {
        onFileClash: { r1: 'rename' },
        createFolders: [
          { area: 'router', path: 'b-2.cfg' },
          { area: 'computer', path: 'b-3.cfg/dalam' },
        ],
      }),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(plan.preview.clashes[0]?.renamedTo).toBe('b-2.cfg');
    expect(creates(plan)).toEqual([]);
  });

  test('Nama otomatis atas nama lama yang terlarang atau melanggar diizinkan', () => {
    for (const [name, renamed] of [
      ['logo.png', 'hotspot/logo-2.png'],
      ['a b.cfg', 'hotspot/a b-2.cfg'],
    ] as const) {
      const plan = planClOperation(
        state(
          [router('r1', name, 'x'), router('r2', `hotspot/${name}`, 'y')],
          [folder('d1', 'router', 'hotspot')],
        ),
        move(aFile('r1'), 'router', `hotspot/${name}`, { onFileClash: { r1: 'rename' } }),
      );
      expect(plan.preview.blockers).toEqual([]);
      expect(updates(plan)).toEqual([`r1:router:${renamed}`]);
    }
  });

  test('Nama otomatis melewati yang sudah terpakai', () => {
    const plan = planClOperation(
      state([...files(), router('r3', 'B-2.cfg', 'teks')], folders()),
      move(aFile('r1'), 'router', 'b.cfg', { onFileClash: { r1: 'rename' } }),
    );
    expect(plan.preview.clashes[0]).toMatchObject({ choice: 'rename', renamedTo: 'b-3.cfg' });
    expect(plan.preview.unresolved).toBe(0);
    expect(updates(plan)).toEqual(['r1:router:b-3.cfg']);
    expect(plan.fileRemovals).toEqual([]);
  });

  test('Timpa berkas router: tujuan terhapus, jalurnya ditempati, router dapat pindah dan ganti isi', () => {
    const plan = planClOperation(
      state(
        [
          router('r1', 'a.cfg', 'teks'),
          router('r2', 'b.cfg', 'teks'),
          script('s1', 's.rsc', '/temp/a.cfg /temp/b.cfg'),
        ],
        [],
      ),
      move(aFile('r1'), 'router', 'B.cfg', { onFileClash: { r1: 'overwrite' } }),
    );
    expect(plan.preview.overwritten).toEqual([{ fileId: 'r2', path: 'b.cfg', area: 'router' }]);
    expect(plan.fileRemovals).toEqual(['r2']);
    expect(updates(plan)).toEqual(['r1:router:b.cfg']);
    expect(plan.rewrites[0]?.text).toBe('/temp/b.cfg /temp/b.cfg');
    expect(plan.preview.routerWork).toEqual([
      { kind: 'moved', from: 'a.cfg', path: 'b.cfg' },
      { kind: 'replaced', path: 'b.cfg' },
    ]);
  });

  test('Timpa berkas router dengan isi yang sama: hanya pindah, tanpa "isi diganti"', () => {
    const same = [router('r1', 'a.cfg', 'teks'), router('r2', 'b.cfg', 'teks')].map((item) => ({
      ...item,
      sha256: 'sama',
    }));
    const plan = planClOperation(
      state(same),
      move(aFile('r1'), 'router', 'b.cfg', { onFileClash: { r1: 'overwrite' } }),
    );
    expect(plan.preview.routerWork).toEqual([{ kind: 'moved', from: 'a.cfg', path: 'b.cfg' }]);
  });

  test('Timpa skrip: firmware yang menunjuk jalur itu tetap menunjuknya dan disebut', () => {
    const plan = planClOperation(
      state(
        [script('s1', 'a.rsc'), script('s2', 'b.rsc')],
        [],
        [firmware('f1', 'AC', 'a.rsc'), firmware('f2', 'XR', 'b.rsc')],
      ),
      move(aFile('s1'), 'computer', 'b.rsc', { onFileClash: { s1: 'overwrite' } }),
    );
    expect(plan.firmwareUpdates).toEqual([{ id: 'f1', scriptPath: 'b.rsc' }]);
    expect(plan.preview.warnings).toEqual([
      'XR: tetap menunjuk b.rsc, kini berisi berkas yang dipindah',
    ]);
    expect(plan.fileRemovals).toEqual(['s2']);
  });
});

describe('bentrok folder', () => {
  const merged = () =>
    state(
      [
        router('r1', 'asal/a.npk'),
        router('r2', 'asal/Sub/b.npk'),
        router('r3', 'Tujuan/a.npk'),
        router('r4', 'Tujuan/sub/c.npk'),
        script('s1', 's.rsc', '/temp/asal/a.npk /temp/asal/Sub/b.npk /temp/Tujuan/a.npk'),
      ],
      [
        folder('d1', 'router', 'asal'),
        folder('d2', 'router', 'asal/Sub'),
        folder('d3', 'router', 'Tujuan'),
        folder('d4', 'router', 'Tujuan/sub'),
      ],
    );
  const op = (extra: Partial<Move> = {}) =>
    move(aFolder('router', 'asal'), 'router', 'tujuan', extra);

  test('tanpa pilihan: hanya bentrok folder, tanpa perubahan', () => {
    const plan = planClOperation(merged(), op());
    expect(plan.preview.folderClash).toEqual({
      path: 'tujuan',
      canMerge: true,
      choice: null,
      renamedTo: null,
    });
    expect(plan.preview.unresolved).toBe(1);
    expectNoChanges(plan);
  });

  test('Gabungkan: bentrok berkas di dalamnya wajib dipilih', () => {
    const plan = planClOperation(merged(), op({ onFolderClash: 'merge' }));
    expect(plan.preview.clashes).toEqual([
      {
        fileId: 'r1',
        from: 'asal/a.npk',
        to: 'Tujuan/a.npk',
        canOverwrite: true,
        reason: '',
        choice: null,
        renamedTo: null,
      },
    ]);
    expect(plan.preview.unresolved).toBe(1);
    expectNoChanges(plan);
  });

  test('Gabungkan dengan subfolder: memakai penulisan folder tujuan', () => {
    const plan = planClOperation(
      merged(),
      op({ onFolderClash: 'merge', onFileClash: { r1: 'rename' } }),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(updates(plan)).toEqual(['r1:router:Tujuan/a-2.npk', 'r2:router:Tujuan/sub/b.npk']);
    expect([...plan.folderRemovals].sort()).toEqual(['d1', 'd2']);
    expect(plan.folderCreates).toEqual([]);
    expect(plan.rewrites[0]?.text).toBe(
      '/temp/Tujuan/a-2.npk /temp/Tujuan/sub/b.npk /temp/Tujuan/a.npk',
    );
  });

  test('folder ke induknya dengan Gabungkan: rujukan berantai tidak saling menimpa', () => {
    const plan = planClOperation(
      state(
        [
          router('r1', 'a/x.npk'),
          router('r2', 'a/b/x.npk'),
          router('r3', 'a/b/b/x.npk'),
          script('s1', 's.rsc', '/temp/a/b/b/x.npk /temp/a/b/x.npk /temp/a/x.npk'),
        ],
        [
          folder('d1', 'router', 'a'),
          folder('d2', 'router', 'a/b'),
          folder('d3', 'router', 'a/b/b'),
        ],
      ),
      move(aFolder('router', 'a/b'), 'router', 'a', {
        onFolderClash: 'merge',
        onFileClash: { r2: 'overwrite' },
      }),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(updates(plan)).toEqual(['r2:router:a/x.npk', 'r3:router:a/b/x.npk']);
    expect(plan.fileRemovals).toEqual(['r1']);
    expect(plan.rewrites[0]?.text).toBe('/temp/a/b/x.npk /temp/a/x.npk /temp/a/x.npk');
    // Baris `a/b/b` menjadi `a/b` dengan id yang sama; baris `a/b` yang melebur ke induknya dibuang.
    expect(moves(plan)).toEqual(['d3:router:a/b']);
    expect(creates(plan)).toEqual([]);
    expect(plan.folderRemovals).toEqual(['d2']);
  });

  test('Nama otomatis untuk folder', () => {
    const plan = planClOperation(merged(), op({ onFolderClash: 'rename' }));
    expect(plan.preview.folderClash).toMatchObject({ choice: 'rename', renamedTo: 'tujuan-2' });
    expect(updates(plan)).toEqual(['r1:router:tujuan-2/a.npk', 'r2:router:tujuan-2/Sub/b.npk']);
    expect(moves(plan)).toEqual(['d1:router:tujuan-2', 'd2:router:tujuan-2/Sub']);
    expect(creates(plan)).toEqual([]);
  });

  test('entri folder baru yang menyamai nama otomatis folder sasaran tidak mengubah hasil', () => {
    const plan = planClOperation(
      merged(),
      op({ onFolderClash: 'rename', createFolders: [{ area: 'router', path: 'tujuan-2' }] }),
    );
    expect(plan).toEqual(planClOperation(merged(), op({ onFolderClash: 'rename' })));
  });

  test('Gabungkan ditolak bila jalurnya dipakai berkas', () => {
    const files = state(
      [script('s1', 'asal/a.rsc'), router('r1', 'tujuan')],
      [folder('d1', 'computer', 'asal')],
    );
    const operation = move(aFolder('computer', 'asal'), 'computer', 'tujuan', {
      onFolderClash: 'merge',
    });
    const plan = planClOperation(files, operation);
    expect(plan.preview.folderClash).toMatchObject({ canMerge: false, choice: null });
    expect(plan.preview.unresolved).toBe(1);
    expectNoChanges(plan);
  });

  test('menggabungkan subfolder ke jalur berkas = penghalang', () => {
    const plan = planClOperation(
      state(
        [script('s1', 'asal/y/a.rsc'), script('s2', 'tujuan/y')],
        [
          folder('d1', 'computer', 'asal'),
          folder('d2', 'computer', 'asal/y'),
          folder('d3', 'computer', 'tujuan'),
        ],
      ),
      move(aFolder('computer', 'asal'), 'computer', 'tujuan', { onFolderClash: 'merge' }),
    );
    expect(plan.preview.blockers).toContain(
      'tujuan/y: Jalur bentrok dengan berkas atau folder lain',
    );
    expectNoChanges(plan);
  });
});

describe('folder baru dari pemilih pohon hanya yang di jalur tujuan (spek §7.2)', () => {
  const into = (area: ClArea, path: string) => ({ area, path });

  test('entri lain diabaikan seluruhnya: area lain, saudara, anak, nama tak sah, dan batas folder', () => {
    const full = state(
      [script('s1', 'a.rsc'), script('s2', 'x.rsc')],
      Array.from({ length: CL_FOLDERS_MAX }, (_, i) => folder(`d${i}`, 'computer', `f${i}`)),
    );
    const ignored = [
      into('router', 'f0'),
      into('computer', 'lepas'),
      into('computer', 'f0/anak'),
      into('computer', 'f0/a.rsc'),
      into('computer', 'c d'),
      into('router', 'x.rsc'),
      into('router', 'settings.json'),
    ];
    for (const toPath of ['f0/a.rsc', 'a.rsc']) {
      const plan = planClOperation(
        full,
        move(aFile('s1'), 'computer', toPath, { createFolders: ignored }),
      );
      expect(plan).toEqual(planClOperation(full, move(aFile('s1'), 'computer', toPath)));
      expect(plan.preview.blockers).toEqual([]);
      expect(creates(plan)).toEqual([]);
    }
  });

  test('induk bertingkat diterima tanpa beda huruf besar/kecil, dan penulisannya dipakai', () => {
    const plan = planClOperation(
      state([script('s1', 'a.rsc')]),
      move(aFile('s1'), 'computer', 'baru/dalam/a.rsc', {
        createFolders: [into('computer', 'BARU'), into('computer', 'baru/Dalam')],
      }),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(creates(plan)).toEqual(['computer:BARU', 'computer:BARU/Dalam']);
    expect(updates(plan)).toEqual(['s1:script:BARU/Dalam/a.rsc']);
  });

  /** `wadah` hanya tersirat di jalur berkas, jadi pemilih lain dapat mengirimnya sebagai folder baru. */
  const implicit = () =>
    state(
      [router('r1', 'asal/x.cfg', 'x'), router('r2', 'wadah/asal/y.cfg', 'y')],
      [folder('d1', 'router', 'asal')],
    );

  test.each([
    ['merge', 'Wadah/asal/x.cfg'],
    ['rename', 'Wadah/asal-2/x.cfg'],
  ] as const)(
    'pindah folder dengan bentrok (%s): induk jalur akhir tetap diterima',
    (choice, to) => {
      const plan = planClOperation(
        implicit(),
        move(aFolder('router', 'asal'), 'router', 'Wadah/asal', {
          onFolderClash: choice,
          createFolders: [into('router', 'Wadah')],
        }),
      );
      expect(plan.preview.blockers).toEqual([]);
      expect(updates(plan)).toEqual([`r1:router:${to}`]);
      expect(creates(plan)).toEqual(['router:Wadah']);
    },
  );

  test('pindah folder ke folder baru yang dipilih: induknya dibuat, folder sasaran memakai barisnya', () => {
    const plan = planClOperation(
      implicit(),
      move(aFolder('router', 'asal'), 'router', 'Baru/Dalam/asal', {
        createFolders: [into('router', 'Baru'), into('router', 'Baru/Dalam')],
      }),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(creates(plan)).toEqual(['router:Baru', 'router:Baru/Dalam']);
    expect(moves(plan)).toEqual(['d1:router:Baru/Dalam/asal']);
  });

  test('berkas dengan Nama otomatis: induknya tetap diterima', () => {
    const plan = planClOperation(
      state([router('r1', 'a.cfg', 'x'), router('r2', 'wadah/a.cfg', 'y')]),
      move(aFile('r1'), 'router', 'wadah/a.cfg', {
        onFileClash: { r1: 'rename' },
        createFolders: [into('router', 'WADAH')],
      }),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(updates(plan)).toEqual(['r1:router:WADAH/a-2.cfg']);
    expect(creates(plan)).toEqual(['router:WADAH']);
  });

  test('tanpa perpindahan: hanya induk jalur sekarang yang dapat diminta', () => {
    const plan = planClOperation(
      state([script('s1', 'g/a.rsc')]),
      move(aFile('s1'), 'computer', 'g/a.rsc', {
        createFolders: [into('computer', 'g'), into('computer', 'lepas'), into('router', 'g')],
      }),
    );
    expect(plan.preview.blockers).toEqual([]);
    expect(creates(plan)).toEqual(['computer:g']);
    expect(plan.fileUpdates).toEqual([]);
  });
});

describe('planToken', () => {
  const base = () =>
    state(
      [router('r1', 'a.npk'), script('s1', 'a.rsc')],
      [folder('d1', 'router', 'x')],
      [firmware('f1', 'AC', 'a.rsc')],
    );
  const operation = move(aFile('r1'), 'router', 'b.npk', {
    onFileClash: { r1: 'rename', s1: 'overwrite' },
  });

  test('stabil terhadap urutan daftar dan kunci pilihan; teks tak ikut', async () => {
    const token = await planToken(base(), operation);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const shuffled = base();
    shuffled.files.reverse();
    (shuffled.files[0] as PlanFile).text = 'lain';
    expect(
      await planToken(
        shuffled,
        move(aFile('r1'), 'router', 'b.npk', { onFileClash: { s1: 'overwrite', r1: 'rename' } }),
      ),
    ).toBe(token);
  });

  const changes: [string, (s: ClPlanState) => void][] = [
    ['headRev', (s) => Object.assign(s.files[0] as object, { headRev: 2 })],
    ['jalur berkas', (s) => Object.assign(s.files[0] as object, { path: 'A.npk' })],
    ['peran', (s) => Object.assign(s.files[0] as object, { role: 'script' })],
    ['jenis', (s) => Object.assign(s.files[0] as object, { kind: 'text' })],
    ['berkas baru', (s) => s.files.push(router('r9', 'z.npk'))],
    ['folder', (s) => Object.assign(s.folders[0] as object, { path: 'X' })],
    ['folder baru', (s) => s.folders.push(folder('d9', 'router', 'y'))],
    ['scriptPath firmware', (s) => Object.assign(s.firmwares[0] as object, { scriptPath: null })],
    ['label firmware', (s) => Object.assign(s.firmwares[0] as object, { label: 'B' })],
    ['waktu firmware', (s) => Object.assign(s.firmwares[0] as object, { updatedAt: 'x' })],
  ];

  test.each(changes)('berubah bila %s berubah', async (_name, mutate) => {
    const changed = base();
    mutate(changed);
    expect(await planToken(changed, operation)).not.toBe(await planToken(base(), operation));
  });

  test('berubah bila operasi atau pilihannya berubah', async () => {
    const tokens = await Promise.all(
      [
        operation,
        move(aFile('r1'), 'router', 'b.npk'),
        move(aFile('r1'), 'router', 'b.npk', { onFileClash: { r1: 'overwrite', s1: 'overwrite' } }),
        move(aFile('r1'), 'router', 'c.npk'),
        move(aFile('r1'), 'computer', 'b.npk'),
        move(aFile('r1'), 'router', 'b.npk', { createFolders: [{ area: 'router', path: 'q' }] }),
        move(aFile('r1'), 'router', 'b.npk', { onFolderClash: 'merge' }),
        remove(aFile('r1')),
        remove(aFile('s1')),
        remove(aFolder('router', 'x')),
      ].map((item) => planToken(base(), item)),
    );
    expect(new Set(tokens).size).toBe(tokens.length);
  });
});

describe('rujukan di berkas teks Router jump (spek 2026-12-05 §5.8)', () => {
  const files = () => [
    router('r1', 'fw/a.cfg', 'x'),
    router('r2', 'fw/daftar.cfg', '/import src-path=/temp/fw/a.cfg'),
    script('s1', 's.rsc', '/temp/fw/daftar.cfg'),
  ];
  const tree = () => state(files(), [folder('d1', 'router', 'fw')]);

  test('ganti nama: diperingatkan dan isinya tidak ditulis ulang', () => {
    const plan = planClOperation(tree(), move(aFile('r1'), 'router', 'fw/b.cfg'));
    expect(plan.rewrites).toEqual([]);
    expect(plan.preview.warnings).toEqual([
      'Berkas router fw/daftar.cfg masih merujuk /temp/fw/a.cfg; ubah manual',
      VARIABLE_WARNING,
    ]);
  });

  test('hapus: menyebut berkas yang akan dihapus', () => {
    const plan = planClOperation(tree(), remove(aFile('r1')));
    expect(plan.preview.warnings).toEqual([
      'Berkas router fw/daftar.cfg merujuk /temp/fw/a.cfg yang akan dihapus',
      VARIABLE_WARNING,
    ]);
  });

  test('pindah ke Komputer: perujuk diperingatkan', () => {
    const plan = planClOperation(tree(), move(aFile('r1'), 'computer', 'a.cfg'));
    expect(plan.preview.warnings).toEqual([
      'Berkas router fw/daftar.cfg masih merujuk /temp/fw/a.cfg; ubah manual',
      VARIABLE_WARNING,
    ]);
  });

  test('perujuk yang ikut dipindah disebut dengan jalur barunya', () => {
    const plan = planClOperation(tree(), move(aFolder('router', 'fw'), 'router', 'os'));
    expect(plan.preview.warnings).toContain(
      'Berkas router os/daftar.cfg masih merujuk /temp/fw/a.cfg; ubah manual',
    );
    expect(plan.rewrites.map((item) => item.fileId)).toEqual(['s1']);
  });
});

describe('operasi massal', () => {
  type MoveBatch = Extract<ClBatchOperation, { type: 'move' }>;
  const moveAll = (
    targets: ClOperationTarget[],
    toArea: ClArea,
    toFolder: string,
    extra: Partial<MoveBatch> = {},
  ): ClBatchOperation => ({ type: 'move', targets, toArea, toFolder, ...extra });
  const removeAll = (targets: ClOperationTarget[]): ClBatchOperation => ({
    type: 'delete',
    targets,
  });
  const CLAIMED = 'Nama ini dipakai berkas lain yang ikut dipindah';

  test('dua berkas dipindah: satu revisi per skrip memuat kedua jalur baru', () => {
    const plan = planClBatch(
      state([
        router('a', 'a.npk'),
        router('b', 'b.npk'),
        script('s', 'mikrotik/AC.rsc', 'x /temp/a.npk\ny /temp/b.npk'),
      ]),
      moveAll([aFile('a'), aFile('b')], 'router', 'MT'),
    );
    expect(plan.rewrites).toHaveLength(1);
    expect(plan.rewrites[0]?.text).toBe('x /temp/MT/a.npk\ny /temp/MT/b.npk');
    expect(plan.preview.scripts).toHaveLength(1);
    expect(plan.preview.scripts[0]?.lines).toHaveLength(2);
    expect(plan.fileUpdates.map((file) => file.path)).toEqual(['MT/a.npk', 'MT/b.npk']);
    expect(plan.folderCreates).toEqual([{ area: 'router', path: 'MT' }]);
    expect(plan.preview.skipped).toEqual([]);
    expect(plan.preview.folderClashes).toEqual([]);
  });

  test('sasaran yang sudah di tujuan dilewati; semuanya dilewati = tanpa perubahan', () => {
    const draft = state(
      [router('a', 'MT/a.npk'), router('b', 'b.npk')],
      [folder('f', 'router', 'MT')],
    );
    const some = planClBatch(draft, moveAll([aFile('a'), aFile('b')], 'router', 'mt'));
    expect(some.preview.skipped).toEqual([{ area: 'router', path: 'MT/a.npk' }]);
    expect(some.fileUpdates).toEqual([{ id: 'b', path: 'MT/b.npk', role: 'router' }]);
    const all = planClBatch(draft, moveAll([aFile('a')], 'router', 'MT'));
    expect(all.preview.skipped).toHaveLength(1);
    expect(all.preview.blockers).toEqual([]);
    expectNoChanges(all);
  });

  test('dua nama sama ke satu tujuan: yang kedua tidak dapat Timpa; Nama otomatis memberi -2', () => {
    const draft = state([router('a', 'x/f.npk'), router('b', 'y/f.npk')]);
    const held = planClBatch(draft, moveAll([aFile('a'), aFile('b')], 'router', 'z'));
    expect(held.preview.clashes).toMatchObject([
      { fileId: 'b', to: 'z/f.npk', canOverwrite: false, reason: CLAIMED, choice: null },
    ]);
    expect(held.preview.unresolved).toBe(1);
    expectNoChanges(held);

    const renamed = planClBatch(
      draft,
      moveAll([aFile('a'), aFile('b')], 'router', 'z', { onFileClash: { b: 'rename' } }),
    );
    expect(renamed.fileUpdates.map((file) => file.path)).toEqual(['z/f.npk', 'z/f-2.npk']);
  });

  test('nama yang diminta sasaran tertahan tidak dapat direbut sasaran berikutnya', () => {
    const draft = state([router('a', 'x/f.npk'), router('b', 'y/f.npk'), router('o', 'z/f.npk')]);
    const held = planClBatch(draft, moveAll([aFile('a'), aFile('b')], 'router', 'z'));
    expect(held.preview.clashes).toMatchObject([
      { fileId: 'a', canOverwrite: true, reason: '' },
      { fileId: 'b', canOverwrite: false, reason: CLAIMED },
    ]);
    expect(held.preview.unresolved).toBe(2);
    const forced = planClBatch(
      draft,
      moveAll([aFile('a'), aFile('b')], 'router', 'z', { onFileClash: { b: 'overwrite' } }),
    );
    expect(forced.preview.blockers).toEqual([`y/f.npk: z/f.npk: ${CLAIMED}`]);
    expectNoChanges(forced);
  });

  test('berkas terpilih yang sudah di tujuan tidak dapat ditimpa', () => {
    const plan = planClBatch(
      state([router('a', 'x/f.npk'), router('o', 'z/f.npk')]),
      moveAll([aFile('a'), aFile('o')], 'router', 'z'),
    );
    expect(plan.preview.skipped).toEqual([{ area: 'router', path: 'z/f.npk' }]);
    expect(plan.preview.clashes).toMatchObject([
      { fileId: 'a', canOverwrite: false, reason: CLAIMED },
    ]);
  });

  test('dua folder bernama sama: bentrok kedua berkunci sasarannya; Gabungkan menggabung isi', () => {
    const draft = state(
      [router('a', 'x/m/a.npk'), router('b', 'y/m/b.npk')],
      [
        folder('x', 'router', 'x'),
        folder('xm', 'router', 'x/m'),
        folder('y', 'router', 'y'),
        folder('ym', 'router', 'y/m'),
      ],
    );
    const targets = [aFolder('router', 'x/m'), aFolder('router', 'y/m')];
    const held = planClBatch(draft, moveAll(targets, 'router', 'z'));
    expect(held.preview.folderClashes).toEqual([
      {
        key: 'folder:router:y/m',
        from: 'y/m',
        path: 'z/m',
        canMerge: true,
        choice: null,
        renamedTo: null,
      },
    ]);
    expect(held.preview.unresolved).toBe(1);
    expectNoChanges(held);

    const merged = planClBatch(
      draft,
      moveAll(targets, 'router', 'z', { onFolderClash: { 'folder:router:y/m': 'merge' } }),
    );
    expect(merged.fileUpdates.map((file) => file.path)).toEqual(['z/m/a.npk', 'z/m/b.npk']);
    expect(merged.folderMoves).toEqual([{ id: 'xm', area: 'router', path: 'z/m' }]);
    expect(merged.folderRemovals).toEqual(['ym']);
    expect(merged.folderCreates).toEqual([{ area: 'router', path: 'z' }]);
  });

  test('yang keluar dari folder di dalam tujuan diproses sebelum yang masuk ke sana', () => {
    const draft = state(
      [router('in', 'x/y/z/f.npk'), router('out', 'w/y/z/f.npk')],
      [
        folder('x', 'router', 'x'),
        folder('xy', 'router', 'x/y'),
        folder('xyz', 'router', 'x/y/z'),
        folder('w', 'router', 'w'),
        folder('wy', 'router', 'w/y'),
        folder('wyz', 'router', 'w/y/z'),
      ],
    );
    const plan = planClBatch(
      draft,
      moveAll([aFolder('router', 'w/y'), aFolder('router', 'x/y/z')], 'router', 'x', {
        onFolderClash: { 'folder:router:w/y': 'merge' },
      }),
    );
    expect(plan.preview.clashes).toEqual([]);
    expect(Object.fromEntries(plan.fileUpdates.map((file) => [file.id, file.path]))).toEqual({
      in: 'x/z/f.npk',
      out: 'x/y/z/f.npk',
    });
  });

  test('folder dan isinya dipilih bersama: isinya tidak diproses dua kali', () => {
    const draft = state([router('a', 'm/a.npk')], [folder('m', 'router', 'm')]);
    const targets = [aFile('a'), aFolder('router', 'm'), aFolder('router', 'M')];
    const moved = planClBatch(draft, moveAll(targets, 'router', 'z'));
    expect(moved.fileUpdates).toEqual([{ id: 'a', path: 'z/m/a.npk', role: 'router' }]);
    expect(moved.preview.moves).toHaveLength(1);
    const removed = planClBatch(draft, removeAll(targets));
    expect(removed.fileRemovals).toEqual(['a']);
    expect(removed.folderRemovals).toEqual(['m']);
    expect(removed.preview.removed).toHaveLength(1);
  });

  test('tujuan di dalam folder terpilih: penghalang, dan sasaran lain pun tidak berubah', () => {
    const plan = planClBatch(
      state(
        [router('a', 'a.npk'), router('b', 'm/b.npk')],
        [folder('m', 'router', 'm'), folder('ms', 'router', 'm/sub')],
      ),
      moveAll([aFile('a'), aFolder('router', 'm')], 'router', 'm/sub'),
    );
    expect(plan.preview.blockers).toEqual([
      'm: Folder tidak dapat dipindah ke dalam dirinya sendiri',
    ]);
    expectNoChanges(plan);
  });

  test('settings.json ikut terpilih: seluruh operasi tertahan', () => {
    const draft = state([settings, router('a', 'a.npk')]);
    const targets = [aFile('a'), aFile('set')];
    for (const operation of [moveAll(targets, 'router', 'z'), removeAll(targets)]) {
      const plan = planClBatch(draft, operation);
      expect(plan.preview.blockers).toEqual([
        'settings.json tidak dapat dipindah, diganti nama, atau dihapus',
      ]);
      expectNoChanges(plan);
    }
  });

  test('batas folder dinilai atas hasil akhir', () => {
    const full = Array.from({ length: CL_FOLDERS_MAX }, (_, index) =>
      folder(`f${index}`, 'router', `d${index}`),
    );
    const draft = state([router('a', 'a.npk'), router('b', 'b.npk')], full);
    const over = planClBatch(draft, moveAll([aFile('a'), aFile('b')], 'router', 'baru'));
    expect(over.preview.blockers).toEqual([CL_FOLDERS_MESSAGE]);
    expectNoChanges(over);
    // Satu folder dilebur sambil satu folder baru dibuat: jumlah akhirnya tetap di batas.
    const swapped = planClBatch(
      state(
        [router('a', 'd0/m/a.npk'), router('b', 'd1/m/b.npk')],
        [...full.slice(0, -2), folder('m0', 'router', 'd0/m'), folder('m1', 'router', 'd1/m')],
      ),
      moveAll([aFolder('router', 'd0/m'), aFolder('router', 'd1/m')], 'router', 'baru', {
        onFolderClash: { 'folder:router:d1/m': 'merge' },
      }),
    );
    expect(swapped.preview.blockers).toEqual([]);
    expect(swapped.folderCreates).toEqual([{ area: 'router', path: 'baru' }]);
    expect(swapped.folderRemovals).toEqual(['m1']);
  });

  test('hapus massal: skrip firmware dikosongkan, pekerjaan router satu daftar', () => {
    const plan = planClBatch(
      state(
        [
          script('s', 'mikrotik/AC.rsc', ':put /temp/a.npk'),
          router('a', 'a.npk'),
          router('b', 'MT/b.npk'),
        ],
        [folder('mt', 'router', 'MT')],
        [firmware('fw', 'AC', 'mikrotik/AC.rsc')],
      ),
      removeAll([aFile('s'), aFile('a'), aFolder('router', 'MT')]),
    );
    expect([...plan.fileRemovals].sort()).toEqual(['a', 'b', 's']);
    expect(plan.folderRemovals).toEqual(['mt']);
    expect(plan.firmwareUpdates).toEqual([{ id: 'fw', scriptPath: null }]);
    expect(plan.preview.firmwares).toMatchObject([{ id: 'fw', to: null }]);
    expect(plan.preview.routerWork).toEqual([
      { kind: 'removed', path: 'MT/b.npk' },
      { kind: 'removed', path: 'a.npk' },
    ]);
  });

  test('urutan sasaran dari klien tidak mengubah rencana maupun penanda', async () => {
    const draft = state([router('a', 'x/f.npk'), router('b', 'y/f.npk')]);
    const one = moveAll([aFile('a'), aFile('b')], 'router', 'z', {
      onFileClash: { b: 'rename' },
    });
    const two = moveAll([aFile('b'), aFile('a')], 'router', 'z', {
      onFileClash: { b: 'rename' },
    });
    expect(planClBatch(draft, two)).toEqual(planClBatch(draft, one));
    expect(await batchToken(draft, two)).toBe(await batchToken(draft, one));
    expect(await batchToken(draft, moveAll([aFile('a')], 'router', 'z'))).not.toBe(
      await batchToken(draft, one),
    );
  });
});
