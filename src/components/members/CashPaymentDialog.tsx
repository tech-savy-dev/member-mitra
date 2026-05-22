// Confirms + dispatches the "Record cash payment" flow for a single member.
//
// Discriminated-union state (pattern #1):
//   idle    — summary + Record button. Default on open.
//   sending — Record button disabled with spinner; user can't cancel mid-flight.
//   success — show receipt summary + WhatsApp delivery badge. Footer collapses
//             to a single Done button.
//   error   — render the message, offer Retry (returns to idle → sending).
//
// IMPORTANT: closing the dialog while it's in `sending` is allowed (Radix's
// outside-click + Esc), but the in-flight `await` keeps running. We guard the
// state setter with a mounted ref so a late resolve doesn't blow up.
//
// Differs from SendPaymentLinkDialog in two ways:
//   1. No "Copy link" CTA in the success body -- cash has no shareable URL.
//   2. Success body surfaces the new expiry date (the immediate value of a
//      cash payment is that the member is now extended; show it).

import { CalendarCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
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
import {
  recordCashPaymentRequest,
  type RecordCashPaymentSuccess,
} from '../../lib/recordCashPayment';
import { formatCurrency } from '../../utils/formatters';
import { formatDateIN } from '../../utils/date';
import type { Member, Plan } from '../../types/models';

type DialogState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'success'; data: RecordCashPaymentSuccess }
  | { kind: 'error'; message: string };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  member: Member;
  plan: Plan;
  currencyCode: string;
  onRecorded?: (data: RecordCashPaymentSuccess) => void;
};

export default function CashPaymentDialog({
  open,
  onOpenChange,
  member,
  plan,
  currencyCode,
  onRecorded,
}: Props) {
  const { toast } = useToast();
  const [state, setState] = useState<DialogState>({ kind: 'idle' });

  // Track mount so a slow in-flight request can't setState after unmount.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Reset whenever the dialog is re-opened so a fresh confirm path always
  // starts in `idle`.
  useEffect(() => {
    if (open) setState({ kind: 'idle' });
  }, [open]);

  async function handleRecord() {
    setState({ kind: 'sending' });
    const result = await recordCashPaymentRequest({
      memberId: member.id,
      planId: plan.id,
    });
    if (!mounted.current) return;

    if (!result.ok) {
      setState({ kind: 'error', message: result.error.message });
      return;
    }

    setState({ kind: 'success', data: result.data });

    if (result.data.whatsappSent) {
      toast({
        variant: 'success',
        title: 'Cash payment recorded',
        description: `WhatsApp receipt delivered to ${member.name}.`,
      });
    } else {
      toast({
        variant: 'warning',
        title: 'Cash payment recorded, WhatsApp receipt failed',
        description: 'Membership extended. Inform the member manually.',
      });
    }

    onRecorded?.(result.data);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record cash payment</DialogTitle>
          <DialogDescription>
            Records a cash payment, extends the membership, and sends a WhatsApp receipt.
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl border border-stone-200 bg-stone-50 p-4 text-sm dark:border-neutral-800 dark:bg-neutral-950/40">
          <dt className="text-neutral-500 dark:text-neutral-400">Member</dt>
          <dd className="font-medium text-neutral-950 dark:text-neutral-50">{member.name}</dd>
          <dt className="text-neutral-500 dark:text-neutral-400">Phone</dt>
          <dd className="font-mono text-xs text-neutral-700 dark:text-neutral-300">
            {member.phone}
          </dd>
          <dt className="text-neutral-500 dark:text-neutral-400">Plan</dt>
          <dd className="text-neutral-900 dark:text-neutral-100">{plan.name}</dd>
          <dt className="text-neutral-500 dark:text-neutral-400">Amount</dt>
          <dd className="font-semibold text-neutral-950 dark:text-neutral-50">
            {formatCurrency(plan.price, currencyCode)}
          </dd>
        </dl>

        {state.kind === 'error' && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300"
          >
            {state.message}
          </div>
        )}

        {state.kind === 'success' && (
          <SuccessBody data={state.data} memberName={member.name} currencyCode={currencyCode} />
        )}

        <DialogFooter>
          {state.kind === 'success' ? (
            <DialogClose asChild>
              <Button type="button" variant="primary" size="lg">
                Done
              </Button>
            </DialogClose>
          ) : (
            <>
              <DialogClose asChild>
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  disabled={state.kind === 'sending'}
                >
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="button"
                variant="primary"
                size="lg"
                loading={state.kind === 'sending'}
                onClick={handleRecord}
              >
                {state.kind === 'error' ? 'Retry' : 'Record payment'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SuccessBody({
  data,
  memberName,
  currencyCode,
}: {
  data: RecordCashPaymentSuccess;
  memberName: string;
  currencyCode: string;
}) {
  const tone = data.whatsappSent
    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300'
    : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300';
  const title = data.whatsappSent
    ? 'Cash payment recorded — WhatsApp receipt sent'
    : 'Cash payment recorded — WhatsApp receipt failed';
  // amountPaise -> whole units for display. formatCurrency takes whole units.
  const amountWhole = Math.round(data.amountPaise / 100);
  return (
    <div className={`space-y-2 rounded-lg border p-3 text-sm ${tone}`}>
      <div className="flex items-center gap-2 font-medium">
        <CalendarCheck className="h-4 w-4" aria-hidden="true" />
        {title}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="opacity-80">Amount</dt>
        <dd className="font-semibold">{formatCurrency(amountWhole, currencyCode)}</dd>
        <dt className="opacity-80">Paid on</dt>
        <dd>{formatDateIN(data.paidOn)}</dd>
        <dt className="opacity-80">New expiry</dt>
        <dd className="font-semibold">{formatDateIN(data.newExpiry)}</dd>
        {!data.whatsappSent && (
          <>
            <dt className="opacity-80">Note</dt>
            <dd>Inform {memberName} about their updated expiry manually.</dd>
          </>
        )}
      </dl>
    </div>
  );
}
