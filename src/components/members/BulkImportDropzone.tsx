import { useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { Upload } from 'lucide-react';
import { cn } from '../../lib/cn';

// Accepted extensions match `parseFile` in `src/lib/import/parsers.ts`. We
// rely on the extension (not MIME) because Safari + Windows Explorer drag-drops
// often hand us `application/octet-stream` for `.xlsx`. The same allow-list is
// echoed into the <input>'s `accept` attribute as a UX hint -- it filters the
// native file picker but doesn't block drag-drop, which is intentional: if a
// drop slips through the picker filter, `parseFile` rejects it with a clear
// "Unsupported file type" error and the dialog surfaces it.
const ACCEPTED_EXT = ['.csv', '.tsv', '.txt', '.xlsx', '.xls'];
const ACCEPT_ATTR = ACCEPTED_EXT.join(',');

type Props = {
  onFile: (file: File) => void;
  disabled?: boolean;
};

// Hand-rolled drop zone -- no react-dropzone dep. Native HTML5 drag events
// + a hidden <input type="file"> sibling cover the two interaction modes:
// click/Enter/Space to open the OS picker, or drag a file onto the area.
// Accessibility: the visible drop area is a labeled button that focuses the
// hidden input on activation, so screen readers and keyboard users hit the
// same path as a click.
export default function BulkImportDropzone({ onFile, disabled }: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  function openPicker() {
    if (disabled) return;
    inputRef.current?.click();
  }

  function handleKey(e: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openPicker();
    }
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    if (!dragging) setDragging(true);
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onFile(file);
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Reset so picking the same filename twice still re-fires onChange.
    e.target.value = '';
    if (file) onFile(file);
  }

  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      aria-describedby="bulk-import-dropzone-hint"
      onClick={openPicker}
      onKeyDown={handleKey}
      onDragOver={handleDragOver}
      onDragEnter={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors',
        'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-500/30',
        dragging
          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/30'
          : 'border-stone-300 bg-stone-50 hover:border-indigo-400 hover:bg-stone-100 dark:border-neutral-700 dark:bg-neutral-900 dark:hover:border-indigo-500 dark:hover:bg-neutral-800',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <span
        className={cn(
          'inline-flex h-12 w-12 items-center justify-center rounded-xl',
          dragging
            ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900 dark:text-indigo-200'
            : 'bg-white text-indigo-700 ring-1 ring-stone-200 dark:bg-neutral-800 dark:text-indigo-300 dark:ring-neutral-700',
        )}
      >
        <Upload className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="space-y-1">
        <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
          Drop a CSV or Excel file here
        </p>
        <p
          id="bulk-import-dropzone-hint"
          className="text-xs text-neutral-600 dark:text-neutral-400"
        >
          or click to browse — .csv, .tsv, .xlsx, .xls
        </p>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTR}
        className="sr-only"
        // Hidden but reachable; the surrounding div forwards keyboard activation.
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleChange}
        disabled={disabled}
      />
    </div>
  );
}
