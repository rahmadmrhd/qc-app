// `?size=` tidak boleh melonggarkan atau mengetatkan izin berkas asli: untuk tiap jenis pemilik dan tiap pembaca,
// jawaban `/files/<id>?size=thumb` sama dengan `/files/<id>` (404 tetap 404; 200 menjadi WebP).
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { jsonOf, restClient } from '@server-test/rest-client';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import sharp from 'sharp';

setDefaultTimeout(60_000);

const B_VIEW = 'lihat-b@gmail.com';
const ITEM_ALL = 'item-semua@gmail.com';
const STICKER_VIEW = 'stiker@gmail.com';
const QR_VIEW = 'qr@gmail.com';

const OWNERS: { type: string; ownerId: string }[] = [
  { type: '', ownerId: '' },
  { type: 'item', ownerId: 'i-a1' },
  { type: 'qrlogo', ownerId: 'qr-1' },
  { type: 'sticker', ownerId: 'st-1' },
  { type: 'stickerguide', ownerId: 'g-1' },
  { type: 'postel', ownerId: 'p-1' },
  { type: 'serial', ownerId: 'sn-a' },
  { type: 'serialproof', ownerId: 'sn-a' },
  { type: 'serialreport', ownerId: 'rep-a' },
];
const READERS = [
  SERIAL_USERS.writer,
  SERIAL_USERS.viewer,
  SERIAL_USERS.service,
  B_VIEW,
  ITEM_ALL,
  STICKER_VIEW,
  QR_VIEW,
];

for (const storage of ['local', 'drive'] as const) {
  describe(`akses ?size= sama dengan berkas asli (penyimpanan ${storage})`, () => {
    let env: TestEnv;
    let rest: ReturnType<typeof restClient>;
    let png: Uint8Array;

    beforeEach(async () => {
      env = await createTestEnv({ FILES_STORAGE_DEFAULT: storage });
      rest = restClient(env);
      await seedSerialWorld(env);
      await seedRole(env, {
        id: 'r-item-manage',
        name: 'Item manage',
        permissions: { item: 'manage' },
      });
      await seedRole(env, {
        id: 'r-sticker',
        name: 'Stiker view',
        permissions: { sticker: 'view' },
      });
      await seedRole(env, { id: 'r-qr', name: 'QR view', permissions: { qrcode: 'view' } });
      await seedUser(env, {
        id: 'u-b-view',
        email: B_VIEW,
        buAssignments: [{ buId: 'bu-b', roleIds: ['r-view'] }],
      });
      await seedUser(env, {
        id: 'u-item',
        email: ITEM_ALL,
        buAssignments: [{ buId: null, roleIds: ['r-item-manage'] }],
      });
      await seedUser(env, { id: 'u-sticker', email: STICKER_VIEW, roleIds: ['r-sticker'] });
      await seedUser(env, { id: 'u-qr', email: QR_VIEW, roleIds: ['r-qr'] });
      await seedSerial(env, { id: 'sn-a', serial: 'AAA1', buId: 'bu-a', itemId: 'i-a1' });
      png = new Uint8Array(
        await sharp({ create: { width: 800, height: 400, channels: 3, background: '#aa3333' } })
          .png()
          .toBuffer(),
      );
    });

    async function fileOf(owner: { type: string; ownerId: string }): Promise<string> {
      const response = await rest.post('/files?width=800&height=400', {
        email: SERIAL_USERS.writer,
        raw: png,
        headers: { 'content-type': 'image/png' },
      });
      expect(response.status).toBe(201);
      const id = (await jsonOf(response)).id as string;
      if (owner.type !== '') {
        await env.DB.prepare('UPDATE files SET owner_type = ?, owner_id = ? WHERE id = ?')
          .bind(owner.type, owner.ownerId, id)
          .run();
      }
      return id;
    }

    test('semua jenis pemilik x semua pembaca: status sama; yang terbaca menjadi WebP', async () => {
      let allowed = 0;
      for (const owner of OWNERS) {
        const id = await fileOf(owner);
        for (const email of READERS) {
          const original = await rest.get(`/files/${id}`, { email });
          const sized = await rest.get(`/files/${id}?size=thumb`, { email });
          expect([owner.type, email, sized.status]).toEqual([owner.type, email, original.status]);
          if (original.status === 200) {
            allowed++;
            expect(sized.headers.get('content-type')).toBe('image/webp');
            expect(original.headers.get('content-type')).toBe('image/png');
            expect(sized.headers.get('etag')).not.toBe(original.headers.get('etag'));
            const bad = await rest.get(`/files/${id}?size=bogus`, { email });
            expect(bad.status).toBe(422);
          } else {
            const bad = await rest.get(`/files/${id}?size=bogus`, { email });
            expect(bad.status).toBe(original.status);
          }
        }
      }
      // Matriks bukan kosong: ada pembaca yang boleh dan yang ditolak.
      expect(allowed).toBeGreaterThan(5);
    });

    test('ETag berbeda per varian lebar dan sama untuk alias (thumb = 320)', async () => {
      const id = await fileOf({ type: '', ownerId: '' });
      const email = SERIAL_USERS.writer;
      const etag = async (size: string) =>
        (await rest.get(`/files/${id}?size=${size}`, { email })).headers.get('etag');
      expect(await etag('thumb')).toBe(await etag('320'));
      expect(await etag('thumb')).not.toBe(await etag('640'));
      expect(await etag('original')).toBe(
        (await rest.get(`/files/${id}`, { email })).headers.get('etag'),
      );
      // 304 per varian
      const tag = (await etag('640')) as string;
      const again = await rest.get(`/files/${id}?size=640`, {
        email,
        headers: { 'if-none-match': tag },
      });
      expect(again.status).toBe(304);
      const other = await rest.get(`/files/${id}?size=160`, {
        email,
        headers: { 'if-none-match': tag },
      });
      expect(other.status).toBe(200);
    });
  });
}
