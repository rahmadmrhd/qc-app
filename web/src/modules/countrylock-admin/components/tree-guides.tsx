import { cn } from '@/lib/utils';
import type { TreeGuide } from '../lib/file-tree';

/**
 * Garis pendukung nesting di depan satu baris pohon (hasil `treeGuides`): satu lajur per tingkat. Hanya hiasan. Wadah
 * barisnya harus `flex items-stretch` tanpa padding tegak pada lajur ini, agar garis antarbaris tersambung.
 */
export function TreeGuides({
  guides,
  className,
}: {
  guides: readonly TreeGuide[];
  className?: string;
}) {
  return guides.map((guide, level) => (
    <span
      // biome-ignore lint/suspicious/noArrayIndexKey: lajur ditentukan tingkatnya, tak pernah berpindah
      key={level}
      aria-hidden="true"
      data-slot="tree-guide"
      className={cn('relative w-5 shrink-0 self-stretch', className)}
    >
      {guide.vertical === 'none' ? null : (
        <span
          className={cn(
            'absolute top-0 left-2 border-l border-border',
            guide.vertical === 'full' ? 'h-full' : 'h-1/2',
          )}
        />
      )}
      {guide.elbow ? (
        <span className="absolute top-1/2 left-2 w-2.5 border-t border-border" />
      ) : null}
    </span>
  ));
}
