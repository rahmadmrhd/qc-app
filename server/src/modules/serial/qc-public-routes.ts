import { nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { problemResponse, toProblem } from '@server/http/problem';
import { limiterAddress } from '@server/http/proxy';
import { type AppBindings, newRequestId } from '@server/http/security';
import { isImageMime } from '@shared/files';
import { FORBIDDEN_QC_FIELD_KEYS, type QcAnswers, type QcFormField } from '@shared/qc-form';
import { isQcResultToken, type SerialQcPublicDto } from '@shared/serial-qc-public';
import { stripControlChars } from '@shared/text';
import { Hono } from 'hono/tiny';
import {
  findQcResultByToken,
  loadQcResultView,
  type QcResultView,
  shownPhotos,
} from './qc-pdf/repo';
import {
  findBuLogo,
  loadBuLogoForPdf,
  loadQcResultPdfFile,
  readProofFileBytes,
} from './qc-pdf/store';
import { cleanQcText } from './qc-result';

/**
 * Halaman publik hasil Form QC (`/api/public/qc-results/:token`): tautan bertoken ACAK 128-bit (kolom `public_token`,
 * tanpa kedaluwarsa, dapat dicabut), tanpa sesi. Semua penolakan (token cacat, tak dikenal, dicabut, hasil atau serial
 * terhapus) dijawab 404 problem+json yang IDENTIK; kegagalan dibatasi 20 per IP per 10 menit (`rate_limits`, kunci
 * `qc-result:<ip>`), tautan sah tidak pernah diblokir pembatas itu. Semua respons `no-store`, `no-referrer`, `noindex`.
 * Token tidak dicatat. DTO daftar putih: tanpa stok, surel, id internal (selain id foto), atau catatan internal.
 */
export const publicQcResultApp = new Hono<AppBindings>();

const FAIL_LIMIT = 20;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const NOT_FOUND_MESSAGE = 'Hasil tidak ditemukan atau tautan sudah tidak berlaku';
const FILE_ID_MAX_LENGTH = 100;

const secured = (response: Response): Response => {
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('X-Robots-Tag', 'noindex');
  return response;
};

const notFound = (): Response =>
  secured(problemResponse(toProblem(appError('NOT_FOUND', NOT_FOUND_MESSAGE), newRequestId())));

const tooMany = (): Response =>
  secured(
    problemResponse(
      toProblem(
        appError('FORBIDDEN', 'Terlalu banyak percobaan, coba lagi nanti'),
        newRequestId(),
        {
          status: 429,
        },
      ),
    ),
  );

const limiterKey = (ip: string): string => `qc-result:${limiterAddress(ip)}`;

type PublicContext = { env: AppBindings['Bindings'] };

async function isBlocked(c: PublicContext): Promise<boolean> {
  const row = await c.env.DB.prepare('SELECT count, window_start FROM rate_limits WHERE `key` = ?')
    .bind(limiterKey(c.env.clientIp ?? 'unknown'))
    .first<{ count: number | string; window_start: number | string }>();
  if (!row) return false;
  const fresh = Number(row.window_start) >= nowOf(c.env) - FAIL_WINDOW_MS;
  return fresh && Number(row.count) >= FAIL_LIMIT;
}

async function recordFailure(c: PublicContext): Promise<void> {
  const now = nowOf(c.env);
  const cutoff = now - FAIL_WINDOW_MS;
  try {
    await c.env.DB.prepare(
      'INSERT INTO rate_limits (`key`, count, window_start) VALUES (?, 1, ?) ON DUPLICATE KEY UPDATE count = IF(window_start < ?, 1, count + 1), window_start = IF(window_start < ?, ?, window_start)',
    )
      .bind(limiterKey(c.env.clientIp ?? 'unknown'), now, cutoff, cutoff, now)
      .run();
  } catch {
    // pembatas best-effort
  }
}

/** Penolakan token: diblokir pembatas = 429, selain itu catat kegagalan dan jawab 404 seragam. */
async function rejectToken(c: PublicContext): Promise<Response> {
  if (await isBlocked(c)) return tooMany();
  await recordFailure(c);
  return notFound();
}

/**
 * Hasil yang boleh dilihat publik untuk `token`: bentuk token diperiksa SEBELUM kueri; hasil harus hidup, belum dicabut,
 * dan serialnya hidup. `null` untuk semua penolakan (pemanggil menjawab 404 seragam).
 */
async function resolveTarget(c: PublicContext, token: string): Promise<QcResultView | null> {
  if (!isQcResultToken(token)) return null;
  const record = await findQcResultByToken(c.env.DB, token);
  if (record?.revokedAt !== '') return null;
  const view = await loadQcResultView(c.env, record);
  if (view?.serial.deleted_at !== '') return null;
  return view;
}

const oneLine = (text: string): string => stripControlChars(text).replace(/\s+/g, ' ').trim();

function cleanFields(fields: readonly QcFormField[]): QcFormField[] {
  return fields.map((field) => ({
    key: field.key,
    type: field.type,
    label: oneLine(field.label),
    help: cleanQcText(field.help),
    required: field.required,
    unit: oneLine(field.unit),
    options: field.options.map(oneLine),
    ...(field.yesLabel ? { yesLabel: oneLine(field.yesLabel) } : {}),
    ...(field.noLabel ? { noLabel: oneLine(field.noLabel) } : {}),
    ...(field.allowNote === true ? { allowNote: true } : {}),
    ...(field.allowNote === true && field.noteLabel ? { noteLabel: oneLine(field.noteLabel) } : {}),
  }));
}

function cleanAnswers(answers: QcAnswers): QcAnswers {
  const out: QcAnswers = Object.create(null) as QcAnswers;
  for (const key of Object.keys(answers)) {
    if (!Object.hasOwn(answers, key) || FORBIDDEN_QC_FIELD_KEYS.has(key)) continue;
    const value: unknown = answers[key];
    if (typeof value === 'string') out[key] = cleanQcText(value);
    else if (Array.isArray(value)) {
      out[key] = value.filter((item): item is string => typeof item === 'string').map(cleanQcText);
    }
  }
  return out;
}

function toPublicDto(view: QcResultView, hasLogo: boolean): SerialQcPublicDto {
  const { record } = view;
  const failNote = cleanQcText(record.failNote);
  const moveFrom = view.buMove ? oneLine(view.buMove.from) : '';
  const moveTo = view.buMove ? oneLine(view.buMove.to) : '';
  const buMove =
    moveFrom !== '' && moveTo !== '' && moveFrom !== moveTo
      ? { from: moveFrom, to: moveTo }
      : undefined;
  return {
    resultId: record.id,
    formName: oneLine(view.formName),
    fields: cleanFields(view.fields),
    answers: cleanAnswers(record.answers),
    verdict: record.verdict,
    ...(record.verdict === 'fail' ? { failNote } : {}),
    serials: view.serials.map(oneLine),
    itemLabel: oneLine(view.itemLabel),
    buLabel: oneLine(view.buLabel),
    ...(buMove ? { buMove } : {}),
    locationLabel: oneLine(view.locationLabel),
    testDate: oneLine(view.testDate),
    photos: shownPhotos(view.photos).map(({ id, label }) => ({ id, label })),
    pdfAvailable: record.pdfFileId !== '',
    hasLogo,
  };
}

publicQcResultApp.get('/qc-results/:token', async (c) => {
  try {
    const view = await resolveTarget(c, c.req.param('token'));
    if (!view) return await rejectToken(c);
    const hasLogo = (await findBuLogo(c.env, view.buId)) !== null;
    return secured(c.json(toPublicDto(view, hasLogo)));
  } catch (error) {
    return secured(problemResponse(toProblem(error, newRequestId())));
  }
});

publicQcResultApp.get('/qc-results/:token/files/:fileId', async (c) => {
  try {
    const view = await resolveTarget(c, c.req.param('token'));
    if (!view) return await rejectToken(c);
    const fileId = c.req.param('fileId');
    // Hanya foto bukti entri hasil ini; id berkas lain (milik hasil/serial lain) = 404 yang sama.
    if (
      fileId === '' ||
      fileId.length > FILE_ID_MAX_LENGTH ||
      !shownPhotos(view.photos).some((photo) => photo.id === fileId)
    ) {
      return notFound();
    }
    const file = await readProofFileBytes(c.env, fileId, view.record.serialId);
    if (!file || !isImageMime(file.mime)) return notFound();
    return secured(
      new Response(file.bytes, {
        status: 200,
        headers: {
          'Content-Type': file.mime,
          'Content-Disposition': 'inline',
          'X-Content-Type-Options': 'nosniff',
        },
      }),
    );
  } catch (error) {
    return secured(problemResponse(toProblem(error, newRequestId())));
  }
});

publicQcResultApp.get('/qc-results/:token/logo', async (c) => {
  try {
    const view = await resolveTarget(c, c.req.param('token'));
    if (!view) return await rejectToken(c);
    // BU hanya dari hasil milik token; klien tak mengirim id apa pun.
    const logo = await loadBuLogoForPdf(c.env, view.buId);
    if (!logo) return notFound();
    return secured(
      new Response(logo.bytes, {
        status: 200,
        headers: {
          'Content-Type': logo.mime,
          'Content-Disposition': 'inline',
          'X-Content-Type-Options': 'nosniff',
        },
      }),
    );
  } catch (error) {
    return secured(problemResponse(toProblem(error, newRequestId())));
  }
});

publicQcResultApp.get('/qc-results/:token/pdf', async (c) => {
  try {
    const view = await resolveTarget(c, c.req.param('token'));
    if (!view) return await rejectToken(c);
    if (view.record.pdfFileId === '') return notFound();
    const pdf = await loadQcResultPdfFile(c.env, view.record, view.serial.serial);
    if (!pdf) return notFound();
    return secured(
      new Response(pdf.bytes, {
        status: 200,
        headers: {
          'Content-Type': pdf.mime,
          'Content-Disposition': `attachment; filename="${pdf.filename}"`,
          'X-Content-Type-Options': 'nosniff',
        },
      }),
    );
  } catch (error) {
    return secured(problemResponse(toProblem(error, newRequestId())));
  }
});
