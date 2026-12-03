import { beforeEach, describe, expect, test } from 'bun:test';
import { seedUser } from '@server-test/access-fixtures';
import { restClient } from '@server-test/rest-client';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

// Kerangka tes rute `{{id}}`: baru memeriksa izin (tanpa sesi 401, tanpa izin 403), yang tidak bergantung pada isi
// rutenya. Lengkapi dengan perilaku sebenarnya (hasil, validasi, konflik, audit) saat rute diimplementasikan.
let env: TestEnv;
let rest: ReturnType<typeof restClient>;

const POLOS = 'polos@gmail.com';

beforeEach(async () => {
  env = await createTestEnv();
  rest = restClient(env);
  await seedUser(env, { id: 'u-polos', email: POLOS });
});

@@bodied: const call = (email: string | null) => rest.{{restMethod}}('{{pathTest}}', { email, body: {} });
@@nobody: const call = (email: string | null) => rest.{{restMethod}}('{{pathTest}}', { email });

describe('{{id}}', () => {
  test('izin {{module}}:{{level}}: tanpa sesi 401, tanpa izin 403', async () => {
    expect((await call(null)).status).toBe(401);
    expect((await call(POLOS)).status).toBe(403);
  });
});
