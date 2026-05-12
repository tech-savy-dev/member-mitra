// Stat / KPI card. Used on the dashboard and the style guide.

import type { LucideIcon } from 'lucide-react';
import { cn } from '../lib/cn';
import { Card, CardContent } from './ui/Card';

export type StatCardTone = 'primary' | 'success' | 'warning' | 'danger';

const toneStyles: Record<StatCardTone, string> = {
  primary:
    'bg-indigo-50 text-indigo-600 ring-indigo-100 dark:bg-indigo-950 dark:text-indigo-400 dark:ring-indigo-900',
  success:
    'bg-emerald-50 text-emerald-600 ring-emerald-100 dark:bg-emerald-950 dark:text-emerald-400 dark:ring-emerald-900',
  warning:
    'bg-amber-50 text-amber-600 ring-amber-100 dark:bg-amber-950 dark:text-amber-400 dark:ring-amber-900',
  danger:
    'bg-rose-50 text-rose-600 ring-rose-100 dark:bg-rose-950 dark:text-rose-400 dark:ring-rose-900',
};

const deltaToneStyles: Record<'success' | 'warning' | 'neutral', string> = {
  success: 'text-emerald-700 dark:text-emerald-400',
  warning: 'text-amber-700 dark:text-amber-400',
  neutral: 'text-neutral-600 dark:text-neutral-400',
};

type StatCardProps = {
  label: string;
  value: string;
  delta?: { value: string; tone: 'success' | 'warning' | 'neutral' };
  icon: LucideIcon;
  tone?: StatCardTone;
};

export default function StatCard({ label, value, delta, icon: Icon, tone = 'primary' }: StatCardProps) {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 p-5 pt-5">
        <div
          className={cn(
            'inline-flex h-9 w-9 items-center justify-center rounded-lg ring-1',
            toneStyles[tone],
          )}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
            {label}
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
            {value}
          </p>
          {delta && (
            <p className={cn('mt-0.5 text-xs font-medium', deltaToneStyles[delta.tone])}>
              {delta.value}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
