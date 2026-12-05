import { newId } from '@server/core/id';
import { storeBlob } from '@server/modules/countrylock/blob-store';
import { sha256Hex } from '@server/modules/countrylock/hash';
import { insertFileStmt, insertRevisionStmt } from '@server/modules/countrylock/repo';
import type { ClFileRole } from '@shared/countrylock-bundle';
import type { TestEnv } from './test-env';

/**
 * Menyisipkan berkas teks Country Lock langsung ke basis data, TANPA validasi: meniru berkas lama yang tersimpan sebelum
 * aturan nama baru. Mengembalikan id berkas.
 */
export async function seedClFile(
  env: TestEnv,
  file: { path: string; role: ClFileRole; text: string },
): Promise<string> {
  const id = newId();
  const now = new Date(env.clock.now()).toISOString();
  await env.DB.batch([
    insertFileStmt(env.DB, {
      id,
      path: file.path,
      role: file.role,
      kind: 'text',
      headRev: 1,
      removedAt: '',
      createdAt: now,
      updatedAt: now,
    }),
    insertRevisionStmt(env.DB, {
      id: newId(),
      fileId: id,
      seq: 1,
      sha256: await sha256Hex(file.text),
      size: new TextEncoder().encode(file.text).length,
      textBody: file.text,
      message: '',
      author: 'lama@gmail.com',
      createdAt: now,
    }),
  ]);
  return id;
}

/**
 * Menyisipkan berkas router BINER dengan satu revisi per isi (urut dari revisi 1), binernya disimpan di Drive palsu:
 * meniru unggahan lama yang selalu disimpan sebagai biner, apa pun isinya. Mengembalikan id berkas.
 */
export async function seedClBinaryFile(
  env: TestEnv,
  file: { path: string; revisions: Uint8Array[] },
): Promise<string> {
  const id = newId();
  const now = new Date(env.clock.now()).toISOString();
  const revisions = [];
  for (const [index, bytes] of file.revisions.entries()) {
    const sha256 = await sha256Hex(bytes);
    await storeBlob(env, { sha256, bytes });
    revisions.push(
      insertRevisionStmt(env.DB, {
        id: newId(),
        fileId: id,
        seq: index + 1,
        sha256,
        size: bytes.length,
        textBody: null,
        message: '',
        author: 'lama@gmail.com',
        createdAt: now,
      }),
    );
  }
  await env.DB.batch([
    insertFileStmt(env.DB, {
      id,
      path: file.path,
      role: 'router',
      kind: 'binary',
      headRev: file.revisions.length,
      removedAt: '',
      createdAt: now,
      updatedAt: now,
    }),
    ...revisions,
  ]);
  return id;
}
