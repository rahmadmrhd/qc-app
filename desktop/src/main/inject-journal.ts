// Catatan inject Tunggal di proses utama (jembatan v31): keadaan yang sedang berjalan dan hasil yang belum dicatat ke
// draft, agar selamat dari muat ulang tampilan. Pola peristiwa Multi: ditulis sebelum renderer diberi tahu, dibuang
// lewat ack, atau oleh catatan ini sendiri bila skrip gagal sebelum verifikasi selagi aplikasi masih hidup. Gagal menulis TIDAK menggagalkan inject (renderer hidup tetap mencatatnya seperti biasa).

import { UNKNOWN_INJECT_MESSAGE } from '@countrylock/bridge-channels';
import type {
  ActiveInject,
  InjectProgressDto,
  InjectRequest,
  InjectResult,
  SingleInjectEvent,
} from '@countrylock/bridge-contract';
import type { SingleEventStore } from './store/multi-event-store';

export interface InjectJournal {
  begin(req: InjectRequest): void;
  /** Dipanggil SEBELUM baris skrip pertama dikirim ke perangkat. */
  scriptStarted(id: string): void;
  /** Dipanggil SEBELUM progres diteruskan ke renderer. */
  progress(event: { id: string } & InjectProgressDto): void;
  finish(req: InjectRequest, result: InjectResult): void;
  active(): ActiveInject | null;
  pending(): SingleInjectEvent[];
  ack(eventIds: readonly string[]): void;
}

export interface InjectJournalDeps {
  events: Pick<SingleEventStore, 'add' | 'list' | 'ack'>;
  emitActive(active: ActiveInject | null): void;
  now?(): number;
}

export function createInjectJournal(deps: InjectJournalDeps): InjectJournal {
  const now = deps.now ?? Date.now;
  let active: ActiveInject | null = null;
  /** Skrip mulai dikirim: perangkat bisa setengah di-inject, jadi sudah ada catatan sementara. */
  let started = false;
  /** Skrip selesai (tahap `verifying`): renderer sudah punya barisnya, jadi hasil apa pun dicatat. */
  let verified = false;

  const write = (
    current: ActiveInject,
    outcome: SingleInjectEvent['outcome'],
    country: string,
    message: string,
  ): void => {
    const { id, firmwareCode: _code, ...rest } = current;
    try {
      deps.events.add({
        ...rest,
        eventId: id,
        outcome,
        country,
        message,
        at: new Date(now()).toISOString(),
      });
    } catch (error) {
      console.error('Hasil inject gagal disimpan:', (error as Error).message);
    }
  };

  /** Hasil belum diketahui: bila aplikasi mati sekarang, barisnya tetap tercatat dan ditandai perlu dicek ulang. */
  const provisional = (current: ActiveInject): void =>
    write(current, 'failed', '', UNKNOWN_INJECT_MESSAGE);

  return {
    begin(req) {
      started = false;
      verified = false;
      active = req.record
        ? {
            ...req.record,
            id: req.id,
            brandId: req.brandId ?? '',
            firmwareCode: req.firmwareCode,
            address: req.target.ip,
            serial: req.knownInfo?.serial ?? '',
            model: req.knownInfo?.model ?? '',
          }
        : null;
      if (active) deps.emitActive(active);
    },
    scriptStarted(id) {
      if (!active || active.id !== id || active.serial === '') return;
      started = true;
      provisional(active);
    },
    progress(event) {
      if (!active || event.id !== active.id || event.stage !== 'verifying' || !event.info) return;
      active = { ...active, serial: event.info.serial, model: event.info.model };
      if (active.serial === '') return;
      verified = true;
      provisional(active);
    },
    finish(req, result) {
      const current = active;
      if (!current || current.id !== req.id) return;
      active = null;
      const serial = result.info?.serial || current.serial;
      if (serial !== '' && (verified || result.ok)) {
        const outcome = result.ok
          ? 'success'
          : result.stage === 'cancelled'
            ? 'cancelled'
            : 'failed';
        write(
          { ...current, serial, model: result.info?.model || current.model },
          outcome,
          result.ok ? (result.info?.country ?? '') : '',
          result.message,
        );
      } else if (started) {
        // Skrip gagal biasa: tidak boleh muncul lagi sebagai hasil pulihan "tidak diketahui".
        try {
          deps.events.ack([current.id]);
        } catch (error) {
          console.error('Catatan inject gagal dibuang:', (error as Error).message);
        }
      }
      deps.emitActive(null);
    },
    active: () => active,
    pending: () => deps.events.list(),
    ack: (eventIds) => deps.events.ack(eventIds),
  };
}
