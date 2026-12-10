// Tahap B: menulis lalu menghapus. HANYA menambah objek baru bernama/berkomentar `qcspike-<runid>` dan menghapusnya
// lagi lewat `.id` yang dikembalikan router. Tidak mengubah atau menghapus objek yang sudah ada.

import {
  type Ctx,
  deleteById,
  deleteFileByName,
  ensureBackup,
  findTestSubnetConflicts,
  PREFIX,
  scanLeftovers,
  sweepRun,
} from './common';
import { createdId, describeRestError, type RestResult } from './rest';

const TEST_ADDRESS = '10.255.254.1/30';
const TEST_POOL = '10.255.254.2-10.255.254.2';

export interface PrecheckResult {
  ok: boolean;
  reason?: string;
}

/** Pra-periksa: tidak ada sisa qcspike*, subnet uji kosong, semua koleksi terbaca. */
export async function precheck(ctx: Ctx): Promise<PrecheckResult> {
  const scan = await scanLeftovers(ctx.rest);
  if (scan.unreadable.length > 0) {
    return {
      ok: false,
      reason: `tidak bisa memastikan router bersih; gagal dibaca: ${scan.unreadable.join(', ')}`,
    };
  }
  if (scan.leftovers.length > 0) {
    return {
      ok: false,
      reason: `ada sisa objek uji lama: ${scan.leftovers.map((l) => l.label).join('; ')}. Jalankan lagi dengan --cleanup-only, lalu ulangi.`,
    };
  }
  const subnet = await findTestSubnetConflicts(ctx.rest);
  if (subnet.unreadable.length > 0) {
    return {
      ok: false,
      reason: `tidak bisa membaca ${subnet.unreadable.join(', ')} untuk memeriksa subnet uji`,
    };
  }
  if (subnet.conflicts.length > 0) {
    return {
      ok: false,
      reason: `subnet uji 10.255.254.0/30 bertumpuk dengan yang sudah ada di router (${subnet.conflicts.join(', ')}); tahap B dibatalkan agar tidak bentrok`,
    };
  }
  return { ok: true };
}

/** Daftarkan objek hasil PUT ke pembersihan SEGERA, termasuk bila respons sukses tak membawa `.id` (dicari lewat penanda). */
async function register(
  ctx: Ctx,
  label: string,
  path: string,
  result: RestResult,
  find: (row: Record<string, unknown>) => boolean,
): Promise<string | undefined> {
  if (!result.ok) return undefined;
  let id = createdId(result);
  if (!id) {
    const { rows } = await ctx.rest.list(path);
    const hit = rows.find(find);
    id = typeof hit?.['.id'] === 'string' ? (hit['.id'] as string) : undefined;
  }
  const finalId = id;
  if (finalId) ctx.cleanup.add('B', label, () => deleteById(ctx.rest, path, finalId));
  else
    ctx.report.note(
      `PUT ${path} sukses tetapi id tidak dapat ditentukan (${label}); periksa manual`,
    );
  return finalId;
}

export async function runStageB(ctx: Ctx): Promise<void> {
  const { report, rest, cleanup, runId } = ctx;
  report.stagesRun.push('B');
  const name = `${PREFIX}-${runId}`;
  const marker = `${name}-marker`;
  const log = ctx.log;

  const pre = await report.step(
    'B',
    'pra-periksa: router bersih dari qcspike* dan subnet uji kosong',
    async () => {
      const result = await precheck(ctx);
      return { ok: result.ok, note: result.reason ?? 'bersih' };
    },
  );
  if (!pre.ok) {
    log(`Tahap B dibatalkan: ${pre.note ?? ''}`);
    report.setFinding(
      'rest-crud',
      'tak terukur',
      `tahap B dibatalkan pada pra-periksa: ${pre.note ?? ''}`,
    );
    return;
  }

  const backed = await ensureBackup(ctx, 'B');
  if (!backed) {
    log('Tahap B dibatalkan: cadangan konfigurasi gagal, tidak ada yang ditulis ke router.');
    report.note(
      'Tahap B dibatalkan karena cadangan konfigurasi gagal (tidak ada penulisan ke router).',
    );
    report.setFinding('rest-crud', 'tak terukur', 'dibatalkan: cadangan konfigurasi gagal');
    return;
  }

  const bridgeBody = { name, comment: name, 'protocol-mode': 'none' };
  let bridgeId: string | undefined;
  const okSteps: Record<string, boolean> = {};
  try {
    // 2) bridge
    const bridge = await report.step('B', 'PUT /interface/bridge (buat bridge uji)', async () => {
      let result = await rest.put('/rest/interface/bridge', bridgeBody);
      let note = 'dengan protocol-mode=none';
      if (!result.ok) {
        note = `dengan protocol-mode=none ditolak (${describeRestError(result)}); mencoba tanpa field itu`;
        result = await rest.put('/rest/interface/bridge', { name, comment: name });
      }
      bridgeId = await register(
        ctx,
        `bridge ${name}`,
        '/rest/interface/bridge',
        result,
        (r) => r.name === name,
      );
      report.saveRaw('B', 'put-bridge', { status: result.status, body: result.json });
      return {
        ok: result.ok && bridgeId !== undefined,
        status: result.status,
        note: result.ok ? `${note}; id ${bridgeId ?? '?'}` : describeRestError(result),
        sample: result.json,
      };
    });
    okSteps.bridge = bridge.ok;

    if (bridgeId) {
      const id = bridgeId;
      okSteps.getById = (
        await report.step('B', 'GET /interface/bridge/<id>', async () => {
          const r = await rest.getById('/rest/interface/bridge', id);
          const body = (r.json ?? {}) as Record<string, unknown>;
          return {
            ok: r.ok && body.name === name,
            status: r.status,
            note: `name=${String(body.name)}`,
            sample: r.json,
          };
        })
      ).ok;
      okSteps.patch = (
        await report.step('B', 'PATCH /interface/bridge/<id> (ubah komentar)', async () => {
          const r = await rest.patch('/rest/interface/bridge', id, { comment: `${name}-patched` });
          const body = (r.json ?? {}) as Record<string, unknown>;
          return {
            ok: r.ok,
            status: r.status,
            note: r.ok ? `komentar kini ${String(body.comment)}` : describeRestError(r),
            sample: r.json,
          };
        })
      ).ok;

      okSteps.address = (
        await report.step('B', 'PUT /ip/address (alamat uji pada bridge uji)', async () => {
          const r = await rest.put('/rest/ip/address', {
            address: TEST_ADDRESS,
            interface: name,
            comment: name,
          });
          await register(
            ctx,
            `address ${TEST_ADDRESS}`,
            '/rest/ip/address',
            r,
            (row) => row.comment === name,
          );
          return {
            ok: r.ok,
            status: r.status,
            note: r.ok ? undefined : describeRestError(r),
            sample: r.json,
          };
        })
      ).ok;

      okSteps.nat = (
        await report.step('B', 'PUT /ip/firewall/nat (masquerade uji, disabled)', async () => {
          const r = await rest.put('/rest/ip/firewall/nat', {
            chain: 'srcnat',
            action: 'masquerade',
            'out-interface': name,
            disabled: 'yes',
            comment: name,
          });
          const nid = await register(
            ctx,
            `nat ${name}`,
            '/rest/ip/firewall/nat',
            r,
            (row) => row.comment === name,
          );
          const body = (r.json ?? {}) as Record<string, unknown>;
          const disabled =
            body.disabled === true || body.disabled === 'true' || body.disabled === 'yes';
          let note = r.ok ? `disabled=${String(body.disabled)}` : describeRestError(r);
          if (r.ok && !disabled && nid) {
            // Aturan NAT tak boleh aktif: hapus seketika bila respons tidak menyatakan disabled.
            await deleteById(rest, '/rest/ip/firewall/nat', nid);
            note += '; TIDAK disabled sesuai permintaan, aturan dihapus seketika';
          }
          return { ok: r.ok && disabled, status: r.status, note, sample: r.json };
        })
      ).ok;
    }

    okSteps.pool = (
      await report.step('B', 'PUT /ip/pool', async () => {
        const r = await rest.put('/rest/ip/pool', { name, ranges: TEST_POOL, comment: name });
        await register(ctx, `pool ${name}`, '/rest/ip/pool', r, (row) => row.name === name);
        return {
          ok: r.ok,
          status: r.status,
          note: r.ok ? undefined : describeRestError(r),
          sample: r.json,
        };
      })
    ).ok;

    let scriptId: string | undefined;
    const script = await report.step(
      'B',
      'PUT /system/script (penanda keadaan berupa objek skrip)',
      async () => {
        const r = await rest.put('/rest/system/script', {
          name: marker,
          source: '# spike',
          comment: name,
        });
        scriptId = await register(
          ctx,
          `script ${marker}`,
          '/rest/system/script',
          r,
          (row) => row.name === marker,
        );
        return {
          ok: r.ok && scriptId !== undefined,
          status: r.status,
          note: r.ok ? undefined : describeRestError(r),
          sample: r.json,
        };
      },
    );
    okSteps.scriptPut = script.ok;
    if (scriptId) {
      const sid = scriptId;
      okSteps.scriptRead = (
        await report.step('B', 'GET /system/script/<id> (baca balik penanda)', async () => {
          const r = await rest.getById('/rest/system/script', sid);
          const body = (r.json ?? {}) as Record<string, unknown>;
          return {
            ok: r.ok && body.source === '# spike' && body.name === marker,
            status: r.status,
            note: `source=${JSON.stringify(body.source)}`,
            sample: r.json,
          };
        })
      ).ok;
    }

    // Galat REST: tiga probe yang tidak mungkin membuat apa pun; id yang tetap kembali tetap didaftarkan.
    const errors: string[] = [];
    if (bridgeId) {
      const dup = await report.step(
        'B',
        'PUT /interface/bridge dengan nama yang sama (duplikat)',
        async () => {
          const r = await rest.put('/rest/interface/bridge', { name });
          if (r.ok)
            await register(
              ctx,
              `bridge duplikat ${name}`,
              '/rest/interface/bridge',
              r,
              () => false,
            );
          errors.push(`duplikat: HTTP ${r.status} ${describeRestError(r)}`);
          return {
            ok: !r.ok,
            status: r.status,
            note: r.ok
              ? 'TERNYATA DITERIMA (diperlakukan sebagai sisa dan dihapus)'
              : describeRestError(r),
            sample: r.json,
          };
        },
      );
      okSteps.dup = dup.ok;
    }
    okSteps.invalid = (
      await report.step('B', 'PUT /ip/pool dengan field salah saja', async () => {
        const r = await rest.put('/rest/ip/pool', { 'qcspike-field-salah': 'x' });
        if (r.ok) await register(ctx, 'pool field-salah', '/rest/ip/pool', r, () => false);
        errors.push(`field salah: HTTP ${r.status} ${describeRestError(r)}`);
        return {
          ok: !r.ok,
          status: r.status,
          note: r.ok ? 'TERNYATA DITERIMA' : describeRestError(r),
          sample: r.json,
        };
      })
    ).ok;
    okSteps.missing = (
      await report.step('B', 'GET /interface/bridge/*FFFFFF (id tak ada)', async () => {
        const r = await rest.getById('/rest/interface/bridge', '*FFFFFF');
        errors.push(`id tak ada: HTTP ${r.status} ${describeRestError(r)}`);
        return {
          ok: !r.ok && r.status === 404,
          status: r.status,
          note: describeRestError(r),
          sample: r.json,
        };
      })
    ).ok;
    report.setFinding(
      'galat-rest',
      okSteps.dup && okSteps.invalid && okSteps.missing ? 'terbukti' : 'gagal',
      errors.join(' | '),
    );

    // REST menulis berkas kecil.
    const fileName = `${name}.txt`;
    okSteps.fileWrite = (
      await report.step('B', 'PUT /file (berkas kecil lewat REST)', async () => {
        cleanup.add('B', `berkas ${fileName}`, () => deleteFileByName(rest, fileName));
        const r = await rest.put('/rest/file', { name: fileName, contents: 'halo' });
        const { rows } = await rest.list('/rest/file');
        const hit = rows.find((row) => String(row.name ?? '').endsWith(fileName));
        return {
          ok: r.ok && hit !== undefined,
          status: r.status,
          note: r.ok
            ? `muncul di /file: ${hit ? `ya (size=${String(hit.size)})` : 'tidak'}`
            : describeRestError(r),
          sample: r.json,
        };
      })
    ).ok;
    report.setFinding(
      'rest-berkas-kecil',
      okSteps.fileWrite ? 'terbukti' : 'gagal',
      okSteps.fileWrite
        ? 'PUT /rest/file {name, contents} membuat berkas'
        : 'REST tidak dapat membuat berkas lewat PUT /file',
    );
  } finally {
    await report.step('B', 'hapus objek uji (terbalik) lalu baca ulang', async () => {
      let failures = await cleanup.run('B');
      // Sapuan cadangan: objek yang ter-PUT tetapi responsnya hilang tak sempat terdaftar.
      const scan = await sweepRun(rest, runId, { log });
      const mine = scan.leftovers;
      const clean = mine.length === 0 && scan.unreadable.length === 0;
      if (clean) {
        cleanup.forgive('B');
        failures = [];
      }
      if (clean) {
        log('Tahap B: BERSIH (tidak ada sisa qcspike*).');
      } else {
        log('Tahap B: ADA SISA. Hapus manual dengan perintah berikut (Terminal Winbox/SSH):');
        for (const l of mine) log(`  ${l.manual}`);
        for (const f of failures) log(`  gagal: ${f.label}: ${f.error}`);
      }
      report.setFact('B', 'pembersihan', {
        bersih: clean,
        sisa: mine.map((l) => ({ label: l.label, perintahManual: l.manual })),
        gagal: failures,
      });
      return {
        ok: clean,
        note: clean ? 'BERSIH' : `${mine.length} sisa, ${failures.length} gagal`,
      };
    });
  }

  const crudOk =
    okSteps.bridge &&
    okSteps.getById &&
    okSteps.patch &&
    okSteps.address &&
    okSteps.pool &&
    okSteps.nat;
  report.setFinding(
    'rest-crud',
    crudOk ? 'terbukti' : 'gagal',
    `bridge ${okSteps.bridge ? 'ok' : 'GAGAL'}, baca ${okSteps.getById ? 'ok' : 'GAGAL'}, ubah ${okSteps.patch ? 'ok' : 'GAGAL'}, address ${okSteps.address ? 'ok' : 'GAGAL'}, pool ${okSteps.pool ? 'ok' : 'GAGAL'}, nat ${okSteps.nat ? 'ok' : 'GAGAL'}; hapus: lihat langkah pembersihan`,
  );
  report.setFinding(
    'penanda-skrip',
    okSteps.scriptPut && okSteps.scriptRead ? 'terbukti' : 'gagal',
    okSteps.scriptPut && okSteps.scriptRead
      ? 'objek /system/script dapat dibuat dan dibaca balik persis'
      : 'objek skrip tidak dapat dibuat atau dibaca balik',
  );
}
