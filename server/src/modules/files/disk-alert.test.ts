import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Env } from '@server/core/env';
import { newId } from '@server/core/id';
import type { Mailer, MailMessage } from '@server/core/mail';
import { ALERT_MIN_INTERVAL_MS } from '@server/modules/backup/alert';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { checkFilesDiskAlert } from './disk-alert';

let sent: MailMessage[];
const mailer: Mailer = {
  async send(message) {
    sent.push(message);
  },
};

async function makeEnv(overrides: Partial<Env> = {}): Promise<TestEnv> {
  return createTestEnv({
    MAILER: mailer,
    ALERT_TO: ['pemilik@example.test'],
    // Sisa disk nyata selalu < 100%: ambang 100 memaksa peringatan; 0 tidak pernah.
    FILES_STORAGE_DEFAULT: 'local',
    FILES_DISK_ALERT_PERCENT: 100,
    ...overrides,
  });
}

beforeEach(() => {
  sent = [];
});

afterEach(() => {
  spyOn(console, 'warn').mockRestore();
});

describe('checkFilesDiskAlert', () => {
  test('sisa ruang di bawah ambang = satu surel Indonesia tanpa jalur lengkap server', async () => {
    const env = await makeEnv();
    expect(await checkFilesDiskAlert(env)).toBe('sent');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toEqual(['pemilik@example.test']);
    expect(sent[0]?.text).toContain('Sisa ruang disk');
    expect(sent[0]?.text).not.toContain(env.FILES_DIR as string);
  });

  test('sekali per 12 jam, lalu terkirim lagi sesudahnya', async () => {
    const env = await makeEnv();
    expect(await checkFilesDiskAlert(env)).toBe('sent');
    expect(await checkFilesDiskAlert(env)).toBe('throttled');
    env.clock.advance(ALERT_MIN_INTERVAL_MS + 1);
    expect(await checkFilesDiskAlert(env)).toBe('sent');
    expect(sent).toHaveLength(2);
  });

  test('sisa ruang di atas ambang = tidak ada surel', async () => {
    const env = await makeEnv({ FILES_DISK_ALERT_PERCENT: 0 });
    expect(await checkFilesDiskAlert(env)).toBe('ok');
    expect(sent).toHaveLength(0);
  });

  test('driver bawaan drive dan objects/ kosong = dilewati tanpa membuat folder', async () => {
    const env = await makeEnv({ FILES_STORAGE_DEFAULT: 'drive' });
    expect(await checkFilesDiskAlert(env)).toBe('skipped');
    expect(sent).toHaveLength(0);
  });

  test('driver bawaan drive tetapi objects/ berisi = diperiksa', async () => {
    const env = await makeEnv({ FILES_STORAGE_DEFAULT: 'drive' });
    const id = newId();
    const dir = join(env.FILES_DIR as string, 'objects', id.slice(-2));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, id), 'x');
    expect(await checkFilesDiskAlert(env)).toBe('sent');
  });

  test('tanpa SMTP atau penerima = dilewati', async () => {
    spyOn(console, 'warn').mockImplementation(() => {});
    const env = await makeEnv({ MAILER: undefined });
    expect(await checkFilesDiskAlert(env)).toBe('skipped');
    const noTo = await makeEnv({ ALERT_TO: [] });
    expect(await checkFilesDiskAlert(noTo)).toBe('skipped');
    expect(sent).toHaveLength(0);
  });
});
