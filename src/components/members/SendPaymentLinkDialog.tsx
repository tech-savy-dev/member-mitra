// Confirms + dispatches the "Send payment link" flow for a single member.
//
// Discriminated-union state (pattern #1 from HANDOVER):
//   idle    — summary + Send button. Default on open.
//   sending — Send button disabled with spinner; user can't cancel mid-flight.
//   success — show shortUrl / reused / whatsappSent. If WhatsApp didn't fire,
//             expose a Copy link button so the operator can paste it manually.
//   error   — render the message, offer Retry (returns to idle → sending).
//
// IMPORTANT: closing the dialog while it's in `sending` is allowed (Radix's
// outside-click + Esc), but the in-flight `await` keeps running. We guard
// the state setter with a mounted ref so a late resolve doesn't blow up.

import { Check, Copy, ExternalLink } from 'lucide-react';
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
import { sendPaymentLinkRequest, type SendPaymentLinkSuccess } from '../../lib/sendPaymentLink';
import { formatCurrency } from '../../utils/formatters';
import type { Member, Plan } from '../../types/models';

type DialogState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'success'; data: SendPaymentLinkSuccess }
  | { kind: 'error'; message: string };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  member: Member;
  plan: Plan;
  currencyCode: string;
  onSent?: (data: SendPaymentLinkSuccess) => void;
};

export default function SendPaymentLinkDialog({
  open,
  onOpenChange,
  member,
  plan,
  currencyCode,
  onSent,
}: Props) {
  const { toast } = useToast();
  const [state, setState] = useState<DialogState>({ kind: 'idle' });
  const [copied, setCopied] = useState(false);

  // Track mount so a slow in-flight request can't setState after unmount.
  // (Operator may close the dialog while sending.)
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Reset whenever the dialog is re-opened so a fresh confirm path always
  // starts in `idle`. Without this, a previous success/error sticks around.
  useEffect(() => {
    if (open) {
      setState({ kind: 'idle' });
      setCopied(false);
    }
  }, [open]);

  async function handleSend() {
    setState({ kind: 'sending' });
    const result = await sendPaymentLinkRequest({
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
        title: result.data.reused ? 'Existing link reused' : 'Payment link sent',
        description: `WhatsApp delivered to ${member.name}.`,
      });
    } else if (result.data.reused) {
      toast({
        variant: 'info',
        title: 'Existing link reused',
        description: 'A pending link for this month was reused. WhatsApp was not re-sent.',
      });
    } else {
      toast({
        variant: 'warning',
        title: 'Link created, WhatsApp failed',
        description: 'Copy the link and share it manually.',
      });
    }

    onSent?.(result.data);
  }

  async function handleCopy() {
    if (state.kind !== 'success') return;
    try {
      await navigator.clipboard.writeText(state.data.shortUrl);
      setCopied(true);
      setTimeout(() => {
        if (mounted.current) setCopied(false);
      }, 1500);
    } catch {
      toast({
        variant: 'danger',
        title: 'Copy failed',
        description: 'Select and copy the link manually.',
      });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send payment link</DialogTitle>
          <DialogDescription>
            Generates a Razorpay link for the selected plan and sends it via WhatsApp.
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
          <SuccessBody data={state.data} onCopy={handleCopy} copied={copied} />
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
                onClick={handleSend}
              >
                {state.kind === 'error' ? 'Retry' : 'Send link'}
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
  onCopy,
  copied,
}: {
  data: SendPaymentLinkSuccess;
  onCopy: () => void;
  copied: boolean;
}) {
  const tone = data.whatsappSent
    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300'
    : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300';
  const title = data.whatsappSent
    ? data.reused
      ? 'Existing pending link reused — WhatsApp re-sent'
      : 'Link created and WhatsApp sent'
    : data.reused
      ? 'Existing pending link reused (no WhatsApp re-send needed)'
      : 'Link created — WhatsApp delivery failed';
  return (
    <div className={`space-y-3 rounded-lg border p-3 text-sm ${tone}`}>
      <div className="font-medium">{title}</div>
      <div className="flex flex-wrap items-center gap-2 break-all text-xs">
        <a
          href={data.shortUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-mono text-neutral-900 underline underline-offset-2 hover:no-underline dark:text-neutral-100"
        >
          {data.shortUrl}
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onCopy}
          aria-label="Copy payment link"
        >
          {copied ? (
            <>
              <Check className="h-4 w-4" aria-hidden="true" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-4 w-4" aria-hidden="true" />
              Copy link
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
