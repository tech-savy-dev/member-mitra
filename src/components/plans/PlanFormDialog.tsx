import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  useToast,
} from '../ui';
import { cn } from '../../lib/cn';
import {
  createPlan,
  updatePlan,
  type UpdatePlanPatch,
} from '../../lib/plans';
import type { Plan } from '../../types/models';
import { formatCurrency, getCurrencySymbol } from '../../utils/formatters';

type CreateMode = {
  mode: 'create';
  gymId: string;
  onCreated: (plan: Plan) => void;
};

type EditMode = {
  mode: 'edit';
  plan: Plan;
  onUpdated: (plan: Plan) => void;
};

type Props = (CreateMode | EditMode) & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // ISO 4217 code from the owning gym (auth.gym.currency). Drives the input
  // label symbol and the success-toast formatting -- no "₹" hardcoded here.
  currencyCode: string;
};

// Common gym plan lengths in India. Custom is always available -- the input
// stays editable; quick-picks just preset it.
const DURATION_PRESETS: ReadonlyArray<{ label: string; days: number }> = [
  { label: 'Monthly', days: 30 },
  { label: 'Quarterly', days: 90 },
  { label: 'Half-yearly', days: 180 },
  { label: 'Yearly', days: 365 },
];

function initialValues(props: Props) {
  if (props.mode === 'edit') {
    return {
      name: props.plan.name,
      durationDays: props.plan.duration_days.toString(),
      price: props.plan.price.toString(),
    };
  }
  return { name: '', durationDays: '', price: '' };
}

export default function PlanFormDialog(props: Props) {
  const { open, onOpenChange, currencyCode } = props;
  const { toast } = useToast();
  const isEdit = props.mode === 'edit';
  const planId = props.mode === 'edit' ? props.plan.id : null;

  const [name, setName] = useState('');
  const [durationDays, setDurationDays] = useState('');
  const [price, setPrice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Re-seed whenever the dialog opens (or, in edit mode, when the underlying
  // plan changes via remount). Mirrors MemberFormDialog.
  useEffect(() => {
    if (!open) return;
    const init = initialValues(props);
    setName(init.name);
    setDurationDays(init.durationDays);
    setPrice(init.price);
    setError(null);
    setSubmitting(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, planId]);

  // parseInt('') returns NaN; lib catches NaN as invalid_duration / invalid_price
  // and surfaces a friendly message in the alert.
  function parseInt10(raw: string): number {
    return parseInt(raw, 10);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    if (props.mode === 'create') {
      const result = await createPlan({
        gymId: props.gymId,
        name,
        durationDays: parseInt10(durationDays),
        price: parseInt10(price),
      });
      setSubmitting(false);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      props.onCreated(result.data);
      toast({
        variant: 'success',
        title: 'Plan added',
        description: `${result.data.name} (${result.data.duration_days} days · ${formatCurrency(result.data.price, currencyCode)}) is ready to assign.`,
      });
      onOpenChange(false);
      return;
    }

    // Edit: defined-keys-only patch. Compare against the original plan, not
    // the form state, so toggling a value back to its original isn't sent.
    const patch: UpdatePlanPatch = {};
    if (name !== props.plan.name) patch.name = name;
    const nextDuration = parseInt10(durationDays);
    if (nextDuration !== props.plan.duration_days) patch.durationDays = nextDuration;
    const nextPrice = parseInt10(price);
    if (nextPrice !== props.plan.price) patch.price = nextPrice;

    if (Object.keys(patch).length === 0) {
      setSubmitting(false);
      toast({
        variant: 'default',
        title: 'No changes',
        description: 'Nothing to save.',
      });
      onOpenChange(false);
      return;
    }

    const result = await updatePlan(props.plan.id, patch);
    setSubmitting(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    props.onUpdated(result.data);
    toast({
      variant: 'success',
      title: 'Plan updated',
      description: `${result.data.name} is saved.`,
    });
    onOpenChange(false);
  }

  const activeDurationDays = parseInt10(durationDays);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit plan' : 'Add plan'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Update this plan’s details. Only changed fields are saved.'
              : 'Define a membership plan you can assign to members.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300"
            >
              {error}
            </div>
          )}
          <FormField
            id="plan-name"
            label="Name"
            required
            hint="Shown to you and on receipts. e.g. Monthly, Quarterly, Annual Pro."
          >
            <Input
              id="plan-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoCapitalize="words"
              sz="lg"
              required
            />
          </FormField>
          <FormField
            id="plan-duration-days"
            label="Duration (days)"
            required
            hint="Whole days. Quick-pick a preset or type your own."
          >
            <div className="flex flex-wrap gap-1.5">
              {DURATION_PRESETS.map((preset) => {
                const isActive = activeDurationDays === preset.days;
                return (
                  <button
                    key={preset.days}
                    type="button"
                    onClick={() => setDurationDays(preset.days.toString())}
                    aria-pressed={isActive}
                    className={cn(
                      'inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium transition-all duration-150 ease-standard focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-500/15',
                      isActive
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-950/50 dark:text-indigo-200'
                        : 'border-stone-200 bg-white text-neutral-700 hover:border-indigo-300 hover:text-indigo-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:border-indigo-700 dark:hover:text-indigo-300',
                    )}
                  >
                    {preset.label} · {preset.days}d
                  </button>
                );
              })}
            </div>
            <Input
              id="plan-duration-days"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={durationDays}
              onChange={(e) => setDurationDays(e.target.value)}
              sz="lg"
              required
              className="mt-2"
            />
          </FormField>
          <FormField
            id="plan-price"
            label={`Price (${getCurrencySymbol(currencyCode)})`}
            required
            hint="Whole units. Use 0 for a free trial."
          >
            <Input
              id="plan-price"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              sz="lg"
              required
            />
          </FormField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="secondary" size="lg">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" size="lg" loading={submitting}>
              {isEdit ? 'Save changes' : 'Add plan'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FormField({
  id,
  label,
  required,
  hint,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  children: ReactNode;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-sm font-medium text-neutral-800 dark:text-neutral-200"
      >
        {label}
        {required && (
          <span aria-hidden="true" className="ml-0.5 text-rose-500">
            *
          </span>
        )}
      </label>
      <div aria-describedby={hintId}>{children}</div>
      {hint && (
        <p id={hintId} className="mt-1 text-xs text-neutral-500 dark:text-neutral-500">
          {hint}
        </p>
      )}
    </div>
  );
}
