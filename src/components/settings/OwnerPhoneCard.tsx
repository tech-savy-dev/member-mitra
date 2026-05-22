// Owner phone editor for the Settings page (Step 12.1). Unlocks the Daily
// Summary cron (Step 10) for any gym whose onboarding never collected a
// WhatsApp number -- those gyms carry the placeholder default
// PLACEHOLDER_OWNER_PHONE and the resolver silently skips them.
//
// The form is a card-scoped controlled input + submit; success refreshes the
// shared auth state so the Dashboard's muted banner clears in the same
// session without a full reload.

import { Phone } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useRefreshAuth } from '../../hooks/useAuth';
import { updateOwnerPhone } from '../../lib/gym';
import { PLACEHOLDER_OWNER_PHONE } from '../../lib/dailySummary/resolveOwnerRecipient';
import type { Gym } from '../../types/models';
import { formatPhone } from '../../utils/formatters';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  useToast,
} from '../ui';

type Props = {
  gym: Gym;
};

export default function OwnerPhoneCard({ gym }: Props) {
  const refreshAuth = useRefreshAuth();
  const { toast } = useToast();
  const [value, setValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Pre-populate with the current phone unless it's the placeholder (in which
  // case we leave the field empty so the owner doesn't have to clear the
  // sentinel before typing).
  useEffect(() => {
    setValue(gym.owner_phone === PLACEHOLDER_OWNER_PHONE ? '' : gym.owner_phone);
    setError(null);
  }, [gym.owner_phone]);

  const isPlaceholder = gym.owner_phone === PLACEHOLDER_OWNER_PHONE;
  const currentDisplay = isPlaceholder
    ? 'Not set — daily summary is paused until you add a number.'
    : formatPhone(gym.owner_phone, gym.country ?? 'IN');

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    const result = await updateOwnerPhone(gym.id, value);
    setSubmitting(false);

    if (!result.ok) {
      setError(result.error.message);
      return;
    }

    await refreshAuth();
    toast({
      variant: 'success',
      title: 'Phone saved',
      description: 'Daily summaries will now arrive on this WhatsApp number.',
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Phone className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          Owner WhatsApp
        </CardTitle>
        <CardDescription>
          The number that receives the end-of-day summary. Must be a WhatsApp-enabled phone.
        </CardDescription>
      </CardHeader>
      <CardContent className="pb-8">
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Current
            </p>
            <p
              className={`mt-0.5 text-sm font-medium ${
                isPlaceholder ? 'text-amber-700 dark:text-amber-400' : ''
              }`}
              data-testid="owner-phone-current"
            >
              {currentDisplay}
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="owner-phone-input"
              className="block text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400"
            >
              New number
            </label>
            <Input
              id="owner-phone-input"
              name="owner_phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+91 98765 43210"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              error={Boolean(error)}
              disabled={submitting}
              aria-describedby={error ? 'owner-phone-error' : undefined}
            />
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Include the country code. A bare 10-digit number is treated as Indian (+91).
            </p>
          </div>

          {error && (
            <p
              id="owner-phone-error"
              role="alert"
              className="text-sm text-rose-600 dark:text-rose-400"
            >
              {error}
            </p>
          )}

          <Button type="submit" loading={submitting} disabled={!value.trim()}>
            Save phone
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
