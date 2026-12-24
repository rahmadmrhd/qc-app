import { toast } from 'sonner';
import { describeError } from '@/lib/api';

/**
 * Membungkus satu proses simpan dengan toast progres: loading -> sukses (id sama) atau galat. `errorToast: false` =
 * toast progres cukup ditutup bila galat ditampilkan inline oleh pemanggil. Galat dilempar ulang.
 */
export async function withSubmitToast<T>(
  id: string,
  run: () => Promise<T>,
  messages: { loading: string; success: string | ((result: T) => string); errorToast?: boolean },
): Promise<T> {
  toast.loading(messages.loading, { id });
  try {
    const result = await run();
    toast.success(
      typeof messages.success === 'function' ? messages.success(result) : messages.success,
      { id },
    );
    return result;
  } catch (error) {
    if (messages.errorToast === false) toast.dismiss(id);
    else toast.error(describeError(error), { id });
    throw error;
  }
}
