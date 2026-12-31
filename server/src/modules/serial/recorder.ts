/**
 * Bukti pencatat baris draft desktop (spek 2027-01-01 §1): menyatakan "akun X pernah masuk di komputer ini", bukan sesi.
 * Kunci turunannya berlabel sendiri, jadi tidak dapat dipakai sebagai sesi atau tautan publik (dan sebaliknya). Izin
 * pencatat dimuat saat dipakai, bukan saat bukti diterbitkan. Tidak pernah dicatat di log atau pesan galat.
 */
import { type Env, nowOf } from '@server/core/env';
import { createLinkSigner } from '@server/core/signed-link';
import { liveWhere } from '@server/core/soft-delete';
import { loadUserContext, type UserContext } from '@server/modules/access/context';
import { canWriteBu } from './access';

const signer = createLinkSigner('qc:serial-recorder:v1');
const DAY_MS = 86_400_000;
const VALID_DAYS = 30;

/** `effective` = yang tercatat sebagai pelaku dan menentukan izin; `saver` = yang menekan Simpan. */
export interface SerialActor {
  effective: UserContext;
  saver: UserContext;
}

/** Akun tanpa baris pengguna (super admin dari konfigurasi) tidak mendapat bukti. */
export function recorderProof(env: Env, user: UserContext): Promise<string | undefined> {
  if (user.userId === null) return Promise.resolve(undefined);
  // Dibulatkan ke awal hari UTC agar `auth.me` tidak berubah setiap dimuat ulang.
  const expiresAt = Math.floor(nowOf(env) / DAY_MS) * DAY_MS + VALID_DAYS * DAY_MS;
  return signer.sign(env.SESSION_SECRET, user.userId, expiresAt);
}

/** Satu resolver per permintaan: tiap bukti diperiksa dan akunnya dimuat sekali. */
export class RecorderResolver {
  private readonly owners = new Map<string, Promise<UserContext | null>>();

  constructor(
    private readonly env: Env,
    private readonly saver: UserContext,
  ) {}

  /** Pencatat bila buktinya sah, akunnya aktif, dan ia `serial: edit` di `buId`; selain itu penyimpan. */
  async actorFor(proof: string | undefined, buId: string): Promise<SerialActor> {
    const saver = this.saver;
    let owner: UserContext | null = null;
    if (proof !== undefined) {
      let found = this.owners.get(proof);
      if (!found) {
        found = this.ownerOf(proof);
        this.owners.set(proof, found);
      }
      owner = await found;
    }
    return { effective: owner !== null && canWriteBu(owner, buId) ? owner : saver, saver };
  }

  private async ownerOf(proof: string): Promise<UserContext | null> {
    const verified = await signer.verify(this.env.SESSION_SECRET, proof, nowOf(this.env));
    if (verified === null) return null;
    const account = await this.env.DB.prepare(
      `SELECT email FROM users WHERE ${liveWhere()} AND id = ? AND status = 'active'`,
    )
      .bind(verified.id)
      .first<{ email: string }>();
    return account ? loadUserContext(this.env, account.email) : null;
  }
}

/** `{ savedBy: nama penyimpan }` bila berbeda dari pelaku, selain itu `{}`. Hanya untuk `data` kejadian. */
export function savedByData(actor: SerialActor): { savedBy?: string } {
  return actor.effective.email === actor.saver.email ? {} : { savedBy: actor.saver.name };
}
