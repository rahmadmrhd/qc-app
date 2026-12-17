import { filterMentionCandidates, type SerialMentionCandidate } from '@shared/serial-mentions';
import { Extension } from '@tiptap/core';
import { ReactRenderer } from '@tiptap/react';
import { Suggestion, type SuggestionOptions } from '@tiptap/suggestion';
import { MentionList, type MentionListHandle } from '../components/mention-list';

export interface CreateSerialMentionOptions {
  /** Getter dinamis agar editor (yang dibuat sekali) selalu melihat daftar unit terkini. */
  getCandidates: () => readonly SerialMentionCandidate[];
  /** `top`: muncul di atas kursor (cocok di sticky-bottom); `bottom`: di bawah kursor. */
  placement?: 'top' | 'bottom';
}

function positionPopup(
  popup: HTMLElement,
  clientRect: (() => DOMRect | null) | null | undefined,
  placement: 'top' | 'bottom',
): void {
  const rect = clientRect?.();
  if (!rect) return;
  const maxLeft = Math.max(8, window.innerWidth - 300);
  const left = Math.min(Math.max(8, rect.left), maxLeft);
  popup.style.left = `${left}px`;
  if (placement === 'top') {
    popup.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 6)}px`;
    popup.style.top = 'auto';
  } else {
    popup.style.top = `${Math.min(window.innerHeight - 240, rect.bottom + 6)}px`;
    popup.style.bottom = 'auto';
  }
}

/**
 * Ekstensi TipTap saran `@` untuk menyisipkan `@<SERIAL> ` sebagai teks polos Markdown: mendukung spasi setelah `@`
 * (`allowSpaces: true`), mencocokkan SN 1, SN 2, dan Merk/Tipe Item, otomatis tutup saat Enter/Escape/tak cocok.
 */
/**
 * Popup saran `@` ditempel ke `document.body`, di luar dialog modal Radix yang memasang `pointer-events: none` pada
 * body dan menutup/mengunci gulir untuk peristiwa di luar kontennya. Pola yang sama dengan daftar combobox:
 * `pointer-events: auto` dan menahan `pointerdown`/`wheel`/`touchmove` agar opsi dapat diklik dan digulir.
 */
function createPopupElement(): HTMLElement {
  const element = document.createElement('div');
  element.style.position = 'fixed';
  element.style.zIndex = '60';
  element.style.pointerEvents = 'auto';
  for (const type of ['pointerdown', 'wheel', 'touchmove']) {
    element.addEventListener(type, (event) => event.stopPropagation());
  }
  document.body.appendChild(element);
  return element;
}

export function createSerialMentionExtension({
  getCandidates,
  placement = 'top',
}: CreateSerialMentionOptions) {
  const suggestion: Omit<SuggestionOptions<SerialMentionCandidate>, 'editor'> = {
    char: '@',
    allowSpaces: true,
    items: ({ query }) => {
      if (query.includes('\n')) return [];
      return filterMentionCandidates(getCandidates(), query).slice(0, 12);
    },
    command: ({ editor, range, props }) => {
      editor.chain().focus().insertContentAt(range, `@${props.serial} `).run();
    },
    render: () => {
      let renderer: ReactRenderer<MentionListHandle> | null = null;
      let popup: HTMLElement | null = null;

      function destroyPopup() {
        renderer?.destroy();
        renderer = null;
        popup?.remove();
        popup = null;
      }

      return {
        onStart(props) {
          if (props.items.length === 0) return;
          popup = createPopupElement();
          renderer = new ReactRenderer(MentionList, {
            props: {
              items: props.items,
              command: (item: SerialMentionCandidate) => props.command(item),
              placement,
            },
            editor: props.editor,
          });
          popup.appendChild(renderer.element);
          positionPopup(popup, props.clientRect, placement);
        },
        onUpdate(props) {
          if (props.items.length === 0) {
            destroyPopup();
            return;
          }
          if (!popup || !renderer) {
            popup = createPopupElement();
            renderer = new ReactRenderer(MentionList, {
              props: {
                items: props.items,
                command: (item: SerialMentionCandidate) => props.command(item),
                placement,
              },
              editor: props.editor,
            });
            popup.appendChild(renderer.element);
          } else {
            renderer.updateProps({
              items: props.items,
              command: (item: SerialMentionCandidate) => props.command(item),
              placement,
            });
          }
          positionPopup(popup, props.clientRect, placement);
        },
        onKeyDown(props) {
          if (props.event.key === 'Escape') {
            destroyPopup();
            return true;
          }
          return renderer?.ref?.onKeyDown(props) ?? false;
        },
        onExit() {
          destroyPopup();
        },
      };
    },
  };

  return Extension.create({
    name: 'serialMention',
    addProseMirrorPlugins() {
      return [
        Suggestion({
          editor: this.editor,
          ...suggestion,
        }),
      ];
    },
  });
}
