import { beforeEach, describe, expect, test } from 'bun:test';
import { loadUserContext } from '@server/modules/access/context';
import { seedBusinessUnit } from '@server-test/access-fixtures';
import { seedBrand, seedItem } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { QcFormField } from '@shared/qc-form';
import { canonicalFieldsJson, parseQcFieldsJson } from './model';
import { listQcForms, saveQcForm } from './service';

let env: TestEnv;

function field(key: string, extra: Partial<QcFormField> = {}): QcFormField {
  return {
    key,
    type: 'text',
    label: key,
    help: '',
    required: false,
    unit: '',
    options: [],
    ...extra,
  };
}

async function admin() {
  const user = await loadUserContext(env, 'admin@gmail.com');
  if (!user) throw new Error('admin tidak termuat');
  return user;
}

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-18T03:00:00.000Z'));
  await seedBusinessUnit(env, { id: 'bu-a', code: 'A' });
  await seedBrand(env, 'PBE');
  await seedItem(env, { id: 'i1', brand: 'PBE', model: 'M1', businessUnitIds: ['bu-a'] });
});

describe('model JSON kanonik', () => {
  test('urutan properti tidak memengaruhi teks kanonik', () => {
    const a = field('k');
    const shuffled = {
      options: [],
      unit: '',
      required: false,
      help: '',
      label: 'k',
      type: 'text',
      key: 'k',
    } as QcFormField;
    expect(canonicalFieldsJson([a])).toBe(canonicalFieldsJson([shuffled]));
  });

  test('properti Yes/No hanya masuk JSON bila terisi; tersimpan dan terbaca kembali utuh', () => {
    const plain = field('k', { type: 'passfail' });
    expect(canonicalFieldsJson([plain])).not.toContain('yesLabel');
    expect(canonicalFieldsJson([plain])).not.toContain('allowNote');
    const rich = field('k', {
      type: 'passfail',
      yesLabel: 'Normal',
      noLabel: 'Rusak',
      allowNote: true,
      noteLabel: 'Keterangan',
    });
    const parsed = parseQcFieldsJson(canonicalFieldsJson([rich]));
    expect(parsed[0]).toMatchObject({
      yesLabel: 'Normal',
      noLabel: 'Rusak',
      allowNote: true,
      noteLabel: 'Keterangan',
    });
  });

  test('data tersimpan rusak dibaca sebagai kosong; form lama dengan key/opsi tak ketat tetap terbaca', () => {
    expect(parseQcFieldsJson('bukan json')).toEqual([]);
    expect(parseQcFieldsJson('{"a":1}')).toEqual([]);
    const legacy = JSON.stringify([
      {
        key: 'spasi key',
        type: 'select',
        label: 'Lama',
        help: '',
        required: false,
        unit: '',
        options: [' A ', 'B'],
      },
      {
        key: 'toString',
        type: 'text',
        label: 'Prototipe',
        help: '',
        required: false,
        unit: '',
        options: [],
      },
    ]);
    const parsed = parseQcFieldsJson(legacy);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.key).toBe('spasi key');
    expect(parsed[0]?.options).toEqual([' A ', 'B']);
    expect(parsed[1]?.key).toBe('toString');
  });
});

describe('saveQcForm', () => {
  test('menyimpan isian Yes/No berlabel kustom dengan catatan; mengubah labelnya membuat versi baru', async () => {
    const user = await admin();
    const yn = field('p', {
      type: 'passfail',
      yesLabel: 'Normal',
      noLabel: 'Rusak',
      allowNote: true,
    });
    const first = await saveQcForm(
      env,
      { name: 'YN', description: '', fields: [yn], itemIds: [] },
      user,
    );
    expect(first.fields[0]).toMatchObject({
      yesLabel: 'Normal',
      noLabel: 'Rusak',
      allowNote: true,
    });
    const second = await saveQcForm(
      env,
      {
        id: first.id,
        expectedUpdatedAt: first.updatedAt,
        name: 'YN',
        description: '',
        fields: [{ ...yn, yesLabel: 'Baik' }],
        itemIds: [],
      },
      user,
    );
    expect(second.version).toBe(first.version + 1);
  });

  test('menyimpan ulang dengan properti isian berurutan lain tidak membuat versi baru', async () => {
    const user = await admin();
    const first = await saveQcForm(
      env,
      { name: 'F', description: '', fields: [field('a')], itemIds: ['i1'] },
      user,
    );
    env.clock.advance(1000);
    const shuffled = [
      { options: [], unit: '', required: false, help: '', label: 'a', type: 'text', key: 'a' },
    ] as QcFormField[];
    const second = await saveQcForm(
      env,
      {
        id: first.id,
        expectedUpdatedAt: first.updatedAt,
        name: 'F',
        description: '',
        fields: shuffled,
        itemIds: ['i1'],
      },
      user,
    );
    expect(second.version).toBe(1);
    expect(second.versionId).toBe(first.versionId);
  });

  test('daftar menurut nama dengan kursor tanpa celah', async () => {
    const user = await admin();
    for (const name of ['B', 'A', 'C']) {
      await saveQcForm(env, { name, description: '', fields: [], itemIds: [] }, user);
      env.clock.advance(1000);
    }
    const page1 = await listQcForms(env, { limit: 1 }, user);
    const page2 = await listQcForms(env, { limit: 1, cursor: page1.nextCursor ?? '' }, user);
    expect([page1.items[0]?.name, page2.items[0]?.name]).toEqual(['A', 'B']);
  });
});
