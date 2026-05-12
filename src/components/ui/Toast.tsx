import * as RadixToast from '@radix-ui/react-toast';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { cn } from '../../lib/cn';

export type ToastVariant = 'default' | 'success' | 'warning' | 'danger' | 'info';

export type ToastOptions = {
  title?: string;
  description?: string;
  variant?: ToastVariant;
  duration?: number;
};

type ToastItem = ToastOptions & { id: string };

type ToastContextValue = {
  toast: (opts: ToastOptions) => void;
};

const ToastCtx = createContext<ToastContextValue | null>(null);

const variantStyles: Record<ToastVariant, string> = {
  default:
    'bg-white border-stone-200 text-neutral-950 dark:bg-neutral-900 dark:border-neutral-800 dark:text-neutral-50',
  success:
    'bg-white border-emerald-200 text-neutral-950 dark:bg-neutral-900 dark:border-emerald-900 dark:text-neutral-50',
  warning:
    'bg-white border-amber-200 text-neutral-950 dark:bg-neutral-900 dark:border-amber-900 dark:text-neutral-50',
  danger:
    'bg-white border-rose-200 text-neutral-950 dark:bg-neutral-900 dark:border-rose-900 dark:text-neutral-50',
  info:
    'bg-white border-sky-200 text-neutral-950 dark:bg-neutral-900 dark:border-sky-900 dark:text-neutral-50',
};

const variantIconColor: Record<ToastVariant, string> = {
  default: 'text-neutral-500',
  success: 'text-emerald-500',
  warning: 'text-amber-500',
  danger: 'text-rose-500',
  info: 'text-sky-500',
};

function VariantIcon({ variant }: { variant: ToastVariant }) {
  const cls = cn('h-5 w-5 shrink-0', variantIconColor[variant]);
  switch (variant) {
    case 'success':
      return <CheckCircle2 className={cls} aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className={cls} aria-hidden="true" />;
    case 'danger':
      return <XCircle className={cls} aria-hidden="true" />;
    case 'info':
      return <Info className={cls} aria-hidden="true" />;
    default:
      return null;
  }
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const toast = useCallback((opts: ToastOptions) => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setItems((prev) => [...prev, { id, ...opts }]);
  }, []);

  const remove = useCallback((id: string) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const value = useMemo<ToastContextValue>(() => ({ toast }), [toast]);

  return (
    <ToastCtx.Provider value={value}>
      <RadixToast.Provider swipeDirection="right" duration={4000}>
        {children}
        {items.map((t) => {
          const variant = t.variant ?? 'default';
          const duration = t.duration ?? (variant === 'danger' ? 6000 : 4000);
          return (
            <RadixToast.Root
              key={t.id}
              duration={duration}
              onOpenChange={(open) => {
                if (!open) remove(t.id);
              }}
              className={cn(
                'relative flex items-start gap-3 rounded-xl border p-4 shadow-lg ring-1 ring-black/5',
                'data-[state=open]:animate-toast-slide-in data-[state=closed]:animate-toast-slide-out',
                variantStyles[variant],
              )}
            >
              <VariantIcon variant={variant} />
              <div className="flex-1 min-w-0">
                {t.title && (
                  <RadixToast.Title className="text-sm font-semibold tracking-tight">
                    {t.title}
                  </RadixToast.Title>
                )}
                {t.description && (
                  <RadixToast.Description className="mt-0.5 text-sm text-neutral-600 dark:text-neutral-400">
                    {t.description}
                  </RadixToast.Description>
                )}
              </div>
              <RadixToast.Close
                aria-label="Dismiss"
                className="shrink-0 rounded-md p-1 text-neutral-500 transition-colors hover:bg-stone-100 hover:text-neutral-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-500/30 dark:hover:bg-neutral-800 dark:hover:text-neutral-50"
              >
                <X className="h-4 w-4" />
              </RadixToast.Close>
            </RadixToast.Root>
          );
        })}
        <RadixToast.Viewport className="fixed bottom-0 right-0 z-[60] m-0 flex w-full max-w-sm list-none flex-col gap-2 p-4 outline-none sm:bottom-auto sm:top-4 sm:right-4" />
      </RadixToast.Provider>
    </ToastCtx.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastCtx);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
