// Memberi tahu proses utama desktop (jembatan v30) apa yang akan hilang bila aplikasi dimulai ulang, supaya pembaruan
// tidak dipasang di atas isian: formulir kotor, penulisan berjalan, atau dialog terbuka. Halaman yang dimuat ulang atau
// crash dibersihkan proses utama sendiri.
import { APP_DOWNLOAD_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type { QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { getBridge } from '@/lib/platform';
import { isAutoInjectOn, isWriting, subscribeBusy } from './busy';
import { hasUnsavedChanges, subscribeUnsavedChanges } from './unsaved-changes';

/** Dialog yang tak memuat isian (Tentang aplikasi) menandai dirinya `data-close-safe`. */
const HELD_DIALOG = ['dialog', 'alertdialog']
  .map((role) => `[role="${role}"]:not([data-state="closed"]):not([data-close-safe])`)
  .join(', ');

const STOPPING_TOAST = 'app-stopping';

export function startUnsavedReporter(client: QueryClient): () => void {
  const bridge = getBridge();
  const report =
    bridge && bridge.version >= APP_DOWNLOAD_BRIDGE_VERSION ? bridge.app.reportUnsaved : undefined;
  if (!report) return () => undefined;
  let last = '';
  const send = (): void => {
    const next = {
      unsaved: hasUnsavedChanges(),
      writing: isWriting() || client.isMutating() > 0,
      dialog: document.querySelector(HELD_DIALOG) !== null,
      autoInject: isAutoInjectOn(),
    };
    const key = Object.values(next).join('|');
    if (key === last) return;
    last = key;
    void report(next).catch(() => {
      last = '';
    });
  };
  const observer = new MutationObserver(send);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-state', 'role', 'data-close-safe'],
  });
  const stops = [
    subscribeUnsavedChanges(send),
    subscribeBusy(send),
    client.getMutationCache().subscribe(send),
  ];
  send();
  // "Hentikan" bisa puluhan detik. Toast, bukan dialog: dialog akan terhitung sebagai kegiatan.
  const stopStopping = bridge?.app.onStopping?.((stopping) => {
    if (stopping) {
      toast.loading('Sedang menghentikan…', { id: STOPPING_TOAST, duration: Infinity });
    } else toast.dismiss(STOPPING_TOAST);
  });
  if (stopStopping) stops.push(stopStopping);
  return () => {
    observer.disconnect();
    for (const stop of stops) stop();
  };
}
