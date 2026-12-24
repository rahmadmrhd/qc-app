import { parseFileRef } from '@shared/files';
import { splitTextWithMentions } from '@shared/serial-mentions';
import { Children, cloneElement, isValidElement, type ReactNode } from 'react';
import type { Components } from 'react-markdown';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '@/lib/utils';
import { useFileUrl } from '@/modules/files/queries';

const SAFE_LINK = /^(https?:|mailto:)/i;

/** Hanya tautan http(s)/mailto dan gambar `qcfile:` yang lolos; atribut URL lain dibuang. */
function urlTransform(url: string, key: string): string | null {
  if (key === 'src') return parseFileRef(url) ? url : null;
  if (key === 'href') return SAFE_LINK.test(url) ? url : null;
  return null;
}

function MarkdownImage({ id, alt }: { id: string; alt: string }) {
  const { url, isLoading, isError } = useFileUrl(id, 1280);
  if (isLoading) {
    return (
      <span
        role="img"
        aria-label="Memuat gambar"
        className="inline-block h-24 w-40 animate-pulse rounded-md bg-muted"
      />
    );
  }
  if (isError || !url) {
    return <span className="text-xs text-muted-foreground">[gambar tidak tersedia]</span>;
  }
  return <img src={url} alt={alt} className="my-2 max-h-96 max-w-full rounded-md border" />;
}

const baseComponents: Components = {
  a: ({ href, children }) =>
    href ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary underline underline-offset-2"
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ src, alt }) => {
    const id = typeof src === 'string' ? parseFileRef(src) : null;
    return id ? <MarkdownImage id={id} alt={alt ?? ''} /> : null;
  },
};

export interface MarkdownMentionConfig {
  serials: ReadonlySet<string>;
  onMentionClick?: (serial: string) => void;
}

function renderWithMentions(children: ReactNode, mentions: MarkdownMentionConfig): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === 'string') {
      const parts = splitTextWithMentions(child, mentions.serials);
      if (parts.length === 1 && parts[0]?.kind === 'text') return child;
      const counts = new Map<string, number>();
      return parts.map((part) => {
        if (part.kind === 'text') return part.value;
        const n = (counts.get(part.serial) ?? 0) + 1;
        counts.set(part.serial, n);
        return (
          <button
            key={`${part.serial}-${n}`}
            type="button"
            onClick={() => mentions.onMentionClick?.(part.serial)}
            className="mx-0.5 inline-flex items-center rounded bg-primary/10 px-1.5 py-0.5 font-mono text-xs font-medium text-primary hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            @{part.serial}
          </button>
        );
      });
    }
    if (isValidElement<{ children?: ReactNode }>(child)) {
      // Jangan ubah node code/pre agar potongan kode literal tidak berubah menjadi chip mention.
      if (child.type === 'code' || child.type === 'pre') return child;
      // Tautan juga dibiarkan: `<button>` di dalam `<a>` adalah elemen interaktif bersarang (HTML tak sah, klik ganda).
      // `a` dipetakan ke komponen (bukan tag string), jadi dikenali dari prop `href` yang lolos `urlTransform`.
      if (child.type === 'a' || typeof (child.props as { href?: unknown }).href === 'string') {
        return child;
      }
      if (child.props.children !== undefined) {
        return cloneElement(child, undefined, renderWithMentions(child.props.children, mentions));
      }
    }
    return child;
  });
}

function mentionComponents(mentions: MarkdownMentionConfig): Components {
  return {
    p: ({ children }) => <p>{renderWithMentions(children, mentions)}</p>,
    li: ({ children }) => <li>{renderWithMentions(children, mentions)}</li>,
    blockquote: ({ children }) => <blockquote>{renderWithMentions(children, mentions)}</blockquote>,
    td: ({ children }) => <td>{renderWithMentions(children, mentions)}</td>,
    th: ({ children }) => <th>{renderWithMentions(children, mentions)}</th>,
  };
}

export interface MarkdownViewProps {
  source: string;
  className?: string;
  /** Penimpa komponen tambahan (mis. checkbox interaktif pada catatan); digabung dengan bawaan. */
  components?: Components;
  /** Sorot `@SERIAL` yang dikenali sebagai tombol interaktif (aman XSS, tanpa HTML mentah). */
  mentions?: MarkdownMentionConfig;
}

/** Render Markdown tanpa HTML mentah (tidak memakai rehype-raw); aman terhadap XSS (PRD FA6). */
export function MarkdownView({
  source,
  className,
  components: extra,
  mentions,
}: MarkdownViewProps) {
  const merged = {
    ...baseComponents,
    ...(mentions ? mentionComponents(mentions) : {}),
    ...(extra ?? {}),
  };
  return (
    <div
      className={cn(
        'space-y-3 break-words text-sm leading-relaxed',
        '[&_h1]:text-xl [&_h1]:font-semibold [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold',
        '[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5',
        '[&_ul.contains-task-list]:list-none [&_ul.contains-task-list]:pl-0 [&_li.task-list-item_input]:mr-2 [&_li.task-list-item_input]:opacity-60',
        '[&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground',
        '[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-xs',
        '[&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3',
        '[&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:px-2 [&_td]:py-1',
        '[&_th]:border [&_th]:bg-muted [&_th]:px-2 [&_th]:py-1 [&_th]:text-left',
        className,
      )}
    >
      <Markdown remarkPlugins={[remarkGfm]} urlTransform={urlTransform} components={merged}>
        {source}
      </Markdown>
    </div>
  );
}
