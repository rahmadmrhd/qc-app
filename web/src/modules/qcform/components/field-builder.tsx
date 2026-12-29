import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { QC_FORM_LIMITS, type QcFormField } from '@shared/qc-form';
import { cn } from 'cn';
import { GripVertical, Plus, Rows3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { canAddField, duplicateField, indentedKeys, newField } from '../lib/fields';
import { FieldEditor } from './field-editor';
import { QcFieldInput } from './field-input';

export interface FieldBuilderProps {
  fields: readonly QcFormField[];
  onChange: (fields: QcFormField[]) => void;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
}

const displayLabel = (field: QcFormField, index: number) =>
  field.label.trim() === '' ? `(isian ${index + 1} belum diberi label)` : field.label;

interface CardProps {
  field: QcFormField;
  index: number;
  active: boolean;
  indented: boolean;
  canDuplicate: boolean;
  onSelect: () => void;
  onChange: (next: QcFormField) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}

function FieldCard({
  field,
  index,
  active,
  indented,
  canDuplicate,
  onSelect,
  onChange,
  onDuplicate,
  onRemove,
}: CardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: field.key });
  const name = displayLabel(field, index);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('list-none', isDragging && 'z-10 opacity-70')}
    >
      {field.type === 'section' && index > 0 ? (
        <hr
          aria-label="Pemisah section"
          className="mb-3 mt-2 border-0 border-t-2 border-dashed border-primary/40"
        />
      ) : null}
      <div
        className={cn(
          'relative rounded-lg border bg-card',
          indented && 'ml-4 sm:ml-8',
          field.type === 'section' && 'border-l-4 border-l-primary',
          active && 'border-primary ring-1 ring-primary',
        )}
      >
        <button
          type="button"
          ref={setActivatorNodeRef}
          aria-label={`Seret untuk mengurutkan ${name}`}
          className="mx-auto flex h-5 w-12 touch-none items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch:h-8"
          {...attributes}
          {...listeners}
        >
          <GripVertical aria-hidden className="size-4 rotate-90" />
        </button>
        {active ? (
          <div className="px-4 pb-4">
            <FieldEditor
              field={field}
              onChange={onChange}
              onDuplicate={onDuplicate}
              onRemove={onRemove}
              canDuplicate={canDuplicate}
            />
          </div>
        ) : (
          <div className="relative px-4 pb-4">
            <div className="pointer-events-none" aria-hidden>
              <QcFieldInput
                field={{ ...field, label: field.label.trim() === '' ? name : field.label }}
                value={undefined}
                onChange={() => undefined}
                disabled
                idPrefix="qcbuild"
              />
            </div>
            <button
              type="button"
              aria-label={`Pilih isian ${name}`}
              aria-pressed={false}
              onClick={onSelect}
              className="absolute inset-0 rounded-b-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * Builder isian gaya formulir: kartu vertikal, kartu terpilih menampilkan editor inline, kartu lain berupa pratinjau.
 * Urutan lewat seret (pegangan di tengah atas kartu; keyboard: Spasi lalu panah) dengan `@dnd-kit`.
 */
export function FieldBuilder({ fields, onChange, selectedKey, onSelect }: FieldBuilderProps) {
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const indented = indentedKeys(fields);
  const addable = canAddField(fields.length);

  function add(type: 'text' | 'section') {
    if (!addable) return;
    const created = newField(type);
    onChange([...fields, created]);
    onSelect(created.key);
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = fields.findIndex((f) => f.key === active.id);
    const to = fields.findIndex((f) => f.key === over.id);
    if (from < 0 || to < 0) return;
    onChange(arrayMove([...fields], from, to));
  }

  function remove(index: number) {
    const next = fields.filter((_, i) => i !== index);
    onChange(next);
    if (fields[index]?.key === selectedKey) {
      onSelect((next[index] ?? next[index - 1])?.key ?? null);
    }
  }

  function duplicate(index: number) {
    const source = fields[index];
    if (!source || !addable) return;
    const copy = duplicateField(source);
    const next = [...fields];
    next.splice(index + 1, 0, copy);
    onChange(next);
    onSelect(copy.key);
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-3">
      {fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada isian. Tambahkan isian pertama.</p>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={fields.map((f) => f.key)} strategy={verticalListSortingStrategy}>
            <ol aria-label="Daftar isian" className="space-y-3">
              {fields.map((field, index) => (
                <FieldCard
                  key={field.key}
                  field={field}
                  index={index}
                  active={field.key === selectedKey}
                  indented={indented.has(field.key)}
                  canDuplicate={addable}
                  onSelect={() => onSelect(field.key)}
                  onChange={(next) => onChange(fields.map((f) => (f.key === next.key ? next : f)))}
                  onDuplicate={() => duplicate(index)}
                  onRemove={() => remove(index)}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}
      <div className="sticky bottom-[calc(var(--action-bar-h,0px)+var(--status-bar-h,0px)+0.5rem)] z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2 shadow-md">
        <span className="mr-auto text-xs text-muted-foreground">
          {`${fields.length} dari ${QC_FORM_LIMITS.fieldsMax} isian`}
        </span>
        <Button
          type="button"
          variant="outline"
          color="secondary"
          disabled={!addable}
          onClick={() => add('section')}
        >
          <Rows3 aria-hidden /> Tambah section
        </Button>
        <Button
          type="button"
          variant="outline"
          color="primary"
          disabled={!addable}
          onClick={() => add('text')}
        >
          <Plus aria-hidden /> Tambah isian
        </Button>
      </div>
    </div>
  );
}
