import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useToast,
} from '../ui';
import { deletePlan } from '../../lib/plans';
import type { Plan } from '../../types/models';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: Plan;
  onDeleted: (planId: string) => void;
};

export default function PlanDeleteDialog({ open, onOpenChange, plan, onDeleted }: Props) {
  const { toast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSubmitting(false);
      setError(null);
    }
  }, [open]);

  async function handleConfirm() {
    setError(null);
    setSubmitting(true);
    const result = await deletePlan(plan.id);
    setSubmitting(false);

    if (result.ok) {
      onDeleted(plan.id);
      toast({
        variant: 'success',
        title: 'Plan deleted',
        description: `${plan.name} was removed from your catalog.`,
      });
      onOpenChange(false);
      return;
    }

    // RLS-hidden or already-gone -- treat as effectively deleted (mirrors
    // MemberDeleteDialog).
    if (result.error.code === 'not_found') {
      onDeleted(plan.id);
      toast({
        variant: 'warning',
        title: 'Already gone',
        description: `${plan.name} was already deleted.`,
      });
      onOpenChange(false);
      return;
    }

    setError(result.error.message);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {plan.name}?</DialogTitle>
          {/* The DB has ON DELETE SET NULL on members.plan_id (see
              0005_plans.sql) -- members on this plan keep their existing
              expiry date, but the plan reference is cleared. Spell that out
              so the owner doesn't fear losing member data. */}
          <DialogDescription>
            This removes the plan from your catalog. Members currently on this
            plan keep their current expiry date, but their plan will show as
            “No plan” until you assign a new one. This action cannot be undone.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300"
          >
            {error}
          </div>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="secondary" size="lg">
              Cancel
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            size="lg"
            loading={submitting}
            onClick={handleConfirm}
          >
            Delete plan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
