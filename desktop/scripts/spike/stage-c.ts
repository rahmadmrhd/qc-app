// Tahap C: SFTP ke /temp. Semua nama berawalan `qcspike`. Persistensi /temp setelah reboot TIDAK diuji (reboot dilarang).

import { randomBytes } from 'node:crypto';
import { type Ctx, deleteById, ensureBackup, PREFIX, scanLeftovers, sweepRun } from './common';
import { createdId, describeRestError, isRestId } from './rest';
import type { SftpApi } from './ssh';

const isNoSuchFile = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown } | undefined)?.code;
  return code === 2 || /no such file|not found|ENOENT/i.test(message);
};

/** Hapus yang mungkin sudah tidak ada: "tak ada" bukan kegagalan pembersihan. */
async function tolerant(run: () => Promise<void>, probe?: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (isNoSuchFile(error)) return;
    if (probe) {
      // Galat SFTP umum (bukan "tidak ada"): bila stat membuktikan item sudah tiada, itu bukan sisa.
      let stillThere = true;
      try {
        await probe();
      } catch {
        stillThere = false;
      }
      if (!stillThere) return;
    }
    throw error;
  }
}

interface RestFile {
  id?: string;
  name: string;
  type: string;
  size: number;
  row: Record<string, unknown>;
}

async function restFiles(ctx: Ctx, contains: string): Promise<RestFile[]> {
  const { rows } = await ctx.rest.list('/rest/file');
  return rows
    .filter((row) => String(row.name ?? '').includes(contains))
    .map((row) => ({
      id: isRestId(row['.id']) ? (row['.id'] as string) : undefined,
      name: String(row.name),
      type: String(row.type ?? ''),
      size: Number(row.size ?? Number.NaN),
      row,
    }));
}

/** REST /file mengikuti perubahan SFTP dengan jeda: coba beberapa kali sampai `ok(hasil)` terpenuhi. */
async function settle(
  ctx: Ctx,
  contains: string,
  ok: (files: RestFile[]) => boolean,
): Promise<RestFile[]> {
  let files = await restFiles(ctx, contains);
  for (let i = 1; i < ctx.timing.settleTries && !ok(files); i += 1) {
    await ctx.sleep(ctx.timing.settleDelayMs);
    files = await restFiles(ctx, contains);
  }
  return files;
}

const num = (value: unknown): number => Number(value);

export async function runStageC(ctx: Ctx): Promise<void> {
  const { report, rest, cleanup, runId, args } = ctx;
  report.stagesRun.push('C');
  const log = ctx.log;
  const root = `/temp/${PREFIX}-${runId}`;
  const sizeBytes = args.bigMb * 1024 * 1024;
  const ok: Record<string, boolean> = {};

  const pre = await report.step(
    'C',
    'pra-periksa: tak ada berkas/folder qcspike* di router',
    async () => {
      const scan = await scanLeftovers(rest);
      const ownBackup = `${PREFIX}-${runId}-backup.rsc`;
      const files = scan.leftovers.filter((l) => l.kind === 'file' && !l.label.endsWith(ownBackup));
      if (scan.unreadable.length > 0)
        return { ok: false, note: `gagal dibaca: ${scan.unreadable.join(', ')}` };
      if (files.length > 0) {
        return {
          ok: false,
          note: `ada sisa berkas uji: ${files.map((f) => f.label).join('; ')}. Jalankan --cleanup-only dulu.`,
        };
      }
      return { ok: true, note: 'bersih' };
    },
  );
  if (!pre.ok) {
    log(`Tahap C dibatalkan: ${pre.note ?? ''}`);
    report.setFinding('sftp-temp', 'tak terukur', `dibatalkan pada pra-periksa: ${pre.note ?? ''}`);
    return;
  }
  if (!(await ensureBackup(ctx, 'C'))) {
    log('Tahap C dibatalkan: cadangan konfigurasi gagal.');
    report.setFinding('sftp-temp', 'tak terukur', 'dibatalkan: cadangan konfigurasi gagal');
    return;
  }

  let sftp: SftpApi | undefined;
  let tempCreatedByUs = false;
  let bigSkipped = false;
  try {
    const open = await report.step('C', 'SFTP: buka sesi', async () => {
      sftp = await ctx.sftp();
      return { ok: true, note: 'sesi SFTP terbuka' };
    });
    if (!open.ok || !sftp) {
      report.setFinding('sftp-temp', 'gagal', `sesi SFTP tidak terbuka: ${open.note ?? ''}`);
      return;
    }
    const api = sftp as SftpApi;

    // Ruang kosong sebelum unggahan besar (/temp bisa berada di RAM pada board kecil).
    await report.step('C', 'periksa ruang kosong sebelum unggahan besar', async () => {
      const r = await rest.get('/rest/system/resource');
      const body = (r.json ?? {}) as Record<string, unknown>;
      const hdd = num(body['free-hdd-space']);
      const mem = num(body['free-memory']);
      const need = sizeBytes * 2;
      const lacking = (!Number.isNaN(hdd) && hdd < need) || (!Number.isNaN(mem) && mem < need);
      if (lacking) bigSkipped = true;
      report.setFact('C', 'ruang', { freeHddSpace: hdd, freeMemory: mem, dibutuhkan: need });
      return {
        ok: !lacking,
        status: r.status,
        note: lacking
          ? `ruang kurang dari 2x ukuran uji (hdd ${hdd}, memori ${mem}, butuh ${need}); unggahan besar DILEWATI`
          : `hdd ${hdd}, memori ${mem}, butuh ${need}`,
      };
    });

    // /temp ada?
    const tempState = await report.step('C', 'cek /temp (SFTP dan REST)', async () => {
      let viaSftp: boolean | string = false;
      try {
        await api.stat('/temp');
        viaSftp = true;
      } catch (error) {
        viaSftp = error instanceof Error ? error.message : String(error);
      }
      const restTemp = (await restFiles(ctx, 'temp')).find(
        (f) => f.name === 'temp' || f.name === 'flash/temp',
      );
      report.setFact('C', 'temp', {
        viaSftp,
        viaRest: restTemp ? { name: restTemp.name, type: restTemp.type } : null,
      });
      return {
        ok: viaSftp === true || restTemp !== undefined,
        note: `SFTP: ${String(viaSftp)}; REST: ${restTemp?.name ?? 'tidak ada'}`,
      };
    });
    if (!tempState.ok) {
      await report.step('C', 'buat /temp lewat REST (belum ada)', async () => {
        const r = await rest.put('/rest/file', { name: 'temp', type: 'directory' });
        if (r.ok) {
          tempCreatedByUs = true;
          // Hapus lewat id yang dikembalikan router; tanpa id, hanya entri bernama persis temp/flash/temp.
          const tempId = createdId(r);
          cleanup.add('C', 'folder /temp buatan spike', async () => {
            if (tempId) return deleteById(rest, '/rest/file', tempId);
            const exact = (await restFiles(ctx, 'temp')).filter(
              (f) => f.name === 'temp' || f.name === 'flash/temp',
            );
            if (exact.length !== 1 || !exact[0]?.id) {
              throw new Error(
                'tidak bisa memastikan folder /temp mana yang dibuat spike; hapus manual bila perlu',
              );
            }
            return deleteById(rest, '/rest/file', exact[0].id);
          });
        }
        return {
          ok: r.ok,
          status: r.status,
          note: r.ok ? 'dibuat; akan dihapus lagi di akhir' : describeRestError(r),
          sample: r.json,
        };
      });
      if (!tempCreatedByUs) {
        await report.step('C', 'buat /temp lewat SFTP mkdir (cadangan)', async () => {
          await api.mkdir('/temp');
          tempCreatedByUs = true;
          cleanup.add('C', 'folder /temp buatan spike', async () => {
            try {
              await tolerant(
                () => api.rmdir('/temp'),
                () => api.stat('/temp'),
              );
            } catch {
              // Sesi SFTP mungkin sudah putus: hapus lewat REST, hanya entri bernama persis temp.
              const exact = (await restFiles(ctx, 'temp')).filter(
                (f) => f.name === 'temp' || f.name === 'flash/temp',
              );
              if (exact.length === 1 && exact[0]?.id)
                await deleteById(rest, '/rest/file', exact[0].id);
              else throw new Error('tidak bisa memastikan folder /temp mana yang dibuat spike');
            }
          });
          return { ok: true, note: 'dibuat; akan dihapus lagi di akhir' };
        });
      }
    }

    // mkdir bertingkat, satu tingkat per panggilan.
    const dirs = [root, `${root}/a`, `${root}/a/b`];
    let dirsOk = true;
    for (const dir of dirs) {
      // Didaftarkan SEBELUM mkdir: mkdir yang kena batas waktu tetap dapat selesai belakangan di router.
      cleanup.add('C', `folder ${dir}`, () =>
        tolerant(
          () => api.rmdir(dir),
          () => api.stat(dir),
        ),
      );
      const res = await report.step('C', `SFTP mkdir ${dir}`, async () => {
        await api.mkdir(dir);
        return { ok: true };
      });
      if (!res.ok) {
        dirsOk = false;
        break;
      }
    }
    ok.mkdir = dirsOk;
    if (!dirsOk) {
      report.setFinding('sftp-temp', 'gagal', 'mkdir bertingkat gagal; lihat langkah mkdir');
      return;
    }

    const deep = `${root}/a/b`;
    const smallContent = Buffer.from('halo dari spike\n', 'utf8');
    const smallPart = `${deep}/kecil.txt.part`;
    const smallFinal = `${deep}/kecil.txt`;
    const bigPart = `${deep}/besar.bin.part`;
    const bigFinal = `${deep}/besar.bin`;

    // Unggah berkas kecil.
    ok.smallUp = (
      await report.step('C', 'SFTP unggah berkas kecil (.part)', async () => {
        cleanup.add('C', `berkas ${smallPart}`, () =>
          tolerant(
            () => api.unlink(smallPart),
            () => api.stat(smallPart),
          ),
        );
        await api.upload(smallPart, smallContent);
        const stat = await api.stat(smallPart);
        const files = await settle(ctx, 'kecil.txt.part', (f) => f.length > 0);
        const restSize = files[0]?.size;
        return {
          ok: stat.size === smallContent.length,
          note: `ukuran SFTP ${stat.size}, REST ${restSize ?? 'tidak terlihat'}, kirim ${smallContent.length}`,
        };
      })
    ).ok;

    // Unggah berkas besar.
    if (!bigSkipped) {
      const big = randomBytes(sizeBytes);
      ok.bigUp = (
        await report.step('C', `SFTP unggah berkas acak ${args.bigMb} MB (.part)`, async () => {
          cleanup.add('C', `berkas ${bigPart}`, () =>
            tolerant(
              () => api.unlink(bigPart),
              () => api.stat(bigPart),
            ),
          );
          const t0 = performance.now();
          await api.upload(bigPart, big);
          const secs = (performance.now() - t0) / 1000;
          const stat = await api.stat(bigPart);
          const files = await settle(
            ctx,
            'besar.bin.part',
            (f) => f.length > 0 && f[0]?.size === sizeBytes,
          );
          const restSize = files[0]?.size;
          const speed = secs > 0 ? (sizeBytes / 1024 / 1024 / secs).toFixed(2) : '?';
          report.setFact('C', 'unggahBesar', {
            mb: args.bigMb,
            detik: Number(secs.toFixed(2)),
            mbPerDetik: speed,
          });
          return {
            ok: stat.size === sizeBytes && restSize === sizeBytes,
            note: `${secs.toFixed(1)} dtk, ${speed} MB/dtk; ukuran SFTP ${stat.size}, REST ${restSize ?? 'tidak terlihat'}, kirim ${sizeBytes}`,
          };
        })
      ).ok;
    } else {
      report.setFinding(
        'sftp-besar',
        'tak terukur',
        'unggahan besar dilewati: ruang kosong di router kurang dari 2x ukuran uji',
      );
    }

    // Ganti nama .part -> akhir.
    ok.rename = (
      await report.step('C', 'SFTP rename .part -> nama akhir (berkas kecil)', async () => {
        cleanup.add('C', `berkas ${smallFinal}`, () =>
          tolerant(
            () => api.unlink(smallFinal),
            () => api.stat(smallFinal),
          ),
        );
        await api.rename(smallPart, smallFinal);
        const stat = await api.stat(smallFinal);
        return { ok: stat.size === smallContent.length, note: `ukuran ${stat.size}` };
      })
    ).ok;
    if (!bigSkipped && ok.bigUp !== undefined) {
      await report.step('C', 'SFTP rename .part -> nama akhir (berkas besar)', async () => {
        cleanup.add('C', `berkas ${bigFinal}`, () =>
          tolerant(
            () => api.unlink(bigFinal),
            () => api.stat(bigFinal),
          ),
        );
        await api.rename(bigPart, bigFinal);
        const stat = await api.stat(bigFinal);
        return { ok: stat.size === sizeBytes, note: `ukuran ${stat.size}` };
      });
    }

    // Daftar dari dua sisi.
    await report.step('C', 'daftar berkas lewat SFTP dan REST (jalur yang terlihat)', async () => {
      const viaSftp = await api
        .readdir(deep)
        .catch(
          (error: unknown) => `galat: ${error instanceof Error ? error.message : String(error)}`,
        );
      const viaRest = (await restFiles(ctx, `${PREFIX}-${runId}`)).map((f) => ({
        name: f.name,
        type: f.type,
        size: f.size,
      }));
      const flash = viaRest.some((f) => f.name.startsWith('flash/'));
      report.setFact('C', 'jalur', { sftp: viaSftp, rest: viaRest, restBerawalanFlash: flash });
      return {
        ok: viaRest.length > 0,
        note: `REST melihat ${viaRest.length} entri; contoh nama: ${viaRest[0]?.name ?? '-'}; berawalan flash/: ${flash ? 'ya' : 'tidak'}`,
      };
    });

    // Cara verifikasi hash (hanya baca).
    await report.step('C', 'verifikasi isi/hash: apa yang terlihat lewat REST', async () => {
      const files = await restFiles(ctx, 'kecil.txt');
      const target = files.find((f) => f.id);
      if (!target?.id) return { ok: false, note: 'berkas uji tidak terlihat di REST' };
      const r = await rest.getById('/rest/file', target.id);
      const body = (r.json ?? {}) as Record<string, unknown>;
      const keys = Object.keys(body);
      const hashFields = keys.filter((k) => /hash|sha|md5|crc|checksum/i.test(k));
      const contents = typeof body.contents === 'string' ? body.contents : undefined;
      const match =
        contents !== undefined
          ? contents.replace(/\r\n/g, '\n') === smallContent.toString('utf8')
          : undefined;
      report.setFact('C', 'verifikasi', {
        kolomREST: keys,
        kolomHash: hashFields,
        kontenTerbaca: contents !== undefined,
        kontenCocok: match,
      });
      report.setFinding(
        'verifikasi-hash',
        hashFields.length > 0 ? 'terbukti' : 'gagal',
        `kolom REST pada berkas: ${keys.join(', ')}; kolom mirip hash: ${hashFields.join(', ') || 'tidak ada'}. ${hashFields.length > 0 ? 'Ada kolom hash yang dapat dipakai.' : 'Tidak ada hash di router: yang tersedia hanya ukuran (SFTP stat dan REST size)'}; field contents ${contents === undefined ? 'tidak ada' : `terbaca untuk berkas teks kecil (${match ? 'cocok' : 'beda'} dengan yang dikirim), bukan pengganti hash untuk berkas biner`}.`,
      );
      return { ok: true, status: r.status, note: `kolom: ${keys.join(', ')}` };
    });

    // Ganti nama ke nama yang SUDAH ada.
    const other = `${deep}/lain.txt.part`;
    const otherContent = Buffer.from('isi lain\n', 'utf8');
    let overwrite = 'tidak terukur';
    await report.step('C', 'SFTP rename ke nama yang sudah ada', async () => {
      cleanup.add('C', `berkas ${other}`, () =>
        tolerant(
          () => api.unlink(other),
          () => api.stat(other),
        ),
      );
      await api.upload(other, otherContent);
      let outcome: string;
      try {
        await api.rename(other, smallFinal);
        const data = await api.readFile(smallFinal);
        outcome = data.equals(otherContent)
          ? 'MENIMPA (rename ke nama yang ada berhasil dan isi diganti)'
          : 'sukses tetapi isi tidak berubah';
      } catch (error) {
        outcome = `DITOLAK: ${error instanceof Error ? error.message : String(error)}`;
      }
      overwrite = outcome;
      return { ok: true, note: outcome };
    });
    report.setFact('C', 'renameKeNamaAda', overwrite);
  } finally {
    report.note(
      tempCreatedByUs
        ? '/temp DIBUAT oleh spike (belum ada sebelumnya) dan dihapus lagi di akhir. Bila proses mati keras, folder bernama persis "temp" itu dapat tertinggal.'
        : '/temp sudah ada sebelum spike (bukan buatan spike) dan tidak disentuh.',
    );
    await report.step('C', 'hapus berkas dan folder uji lalu baca ulang', async () => {
      // Panggilan SFTP yang kena batas waktu masih dapat selesai di router: tunggu dulu, baru bersihkan.
      await sftp?.settle(5000);
      let failures = await cleanup.run('C');
      // Sapuan cadangan lewat REST (sesi SFTP mungkin putus; objek mungkin tak sempat terdaftar).
      const scan = await sweepRun(rest, runId, { log });
      const mine = scan.leftovers.filter((l) => l.kind === 'file');
      const tempLeft = failures.filter((f) => f.label.includes('/temp buatan spike'));
      const filesClean = mine.length === 0 && scan.unreadable.length === 0;
      const clean = filesClean && tempLeft.length === 0;
      if (filesClean) {
        failures = tempLeft;
        if (tempLeft.length === 0) cleanup.forgive('C');
      }
      if (clean) log('Tahap C: BERSIH (tidak ada sisa qcspike* di /file).');
      else {
        log('Tahap C: ADA SISA. Hapus manual (Terminal RouterOS), terdalam dulu:');
        for (const l of mine) log(`  ${l.manual}`);
        for (const f of failures) log(`  gagal: ${f.label}: ${f.error}`);
      }
      report.setFact('C', 'pembersihan', {
        bersih: clean,
        sisa: mine.map((l) => ({ label: l.label, perintahManual: l.manual })),
        gagal: failures,
        folderTempDibuatSpike: tempCreatedByUs,
      });
      return {
        ok: clean,
        note: clean ? 'BERSIH' : `${mine.length} sisa, ${failures.length} gagal`,
      };
    });
  }

  const smallOk = ok.mkdir && ok.smallUp && ok.rename;
  report.setFinding(
    'sftp-temp',
    smallOk ? 'terbukti' : 'gagal',
    `mkdir bertingkat ${ok.mkdir ? 'ok' : 'GAGAL'}, unggah kecil ${ok.smallUp ? 'ok' : 'GAGAL'}, rename .part ${ok.rename ? 'ok' : 'GAGAL'}; rename ke nama yang ada: ${String(report.facts.C?.renameKeNamaAda ?? 'tak terukur')}; /temp dibuat spike: ${tempCreatedByUs ? 'ya' : 'tidak (sudah ada)'}. Persistensi setelah reboot BELUM diuji.`,
  );
  if (!report.findings.has('sftp-besar')) {
    report.setFinding(
      'sftp-besar',
      ok.bigUp ? 'terbukti' : 'gagal',
      ok.bigUp
        ? `berkas ${args.bigMb} MB terunggah; ${JSON.stringify(report.facts.C?.unggahBesar)}; ukuran cocok di SFTP dan REST`
        : 'unggahan besar gagal atau ukuran tidak cocok',
    );
  }
  const pathFact = report.facts.C?.jalur as { restBerawalanFlash?: boolean } | undefined;
  report.setFinding(
    'path-temp',
    pathFact ? 'terbukti' : 'tak terukur',
    pathFact
      ? `SFTP memakai jalur /temp/...; REST menamai berkas ${pathFact.restBerawalanFlash ? 'dengan' : 'tanpa'} awalan flash/ (lihat fakta jalur)`
      : 'jalur tidak sempat dibandingkan',
  );
}
