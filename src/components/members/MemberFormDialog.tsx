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
import {
  createMember,
  updateMember,
  type UpdateMemberPatch,
} from '../../lib/members';
import type { Member } from '../../types/models';
import { todayIN } from '../../utils/date';

type CreateMode = {
  mode: 'create';
  gymId: string;
  onCreated: (member: Member) => void;
};

type EditMode = {
  mode: 'edit';
  member: Member;
  onUpdated: (member: Member) => void;
};

type Props = (CreateMode | EditMode) & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function initialValues(props: Props) {
  if (props.mode === 'edit') {
    return {
      name: props.member.name,
      phone: props.member.phone,
      email: props.member.email ?? '',
      joinedOn: props.member.joined_on,
    };
  }
  return { name: '', phone: '', email: '', joinedOn: todayIN() };
}

export default function MemberFormDialog(props: Props) {
  const { open, onOpenChange } = props;
  const { toast } = useToast();
  const isEdit = props.mode === 'edit';
  const memberId = props.mode === 'edit' ? props.member.id : null;

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [joinedOn, setJoinedOn] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Re-seed the form whenever the dialog opens (or, in edit mode, when the
  // underlying member changes -- which currently only happens via a remount,
  // but the guard keeps the contract honest).
  useEffect(() => {
    if (!open) return;
    const init = initialValues(props);
    setName(init.name);
    setPhone(init.phone);
    setEmail(init.email);
    setJoinedOn(init.joinedOn);
    setError(null);
    setSubmitting(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, memberId]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    if (props.mode === 'create') {
      const result = await createMember({
        gymId: props.gymId,
        name,
        phone,
        email: email.trim() || null,
        joinedOn,
      });
      setSubmitting(false);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      props.onCreated(result.data);
      toast({
        variant: 'success',
        title: 'Member added',
        description: `${result.data.name} (${result.data.phone}) joined your gym.`,
      });
      onOpenChange(false);
      return;
    }

    // Edit: build a patch with only fields the user actually changed, so the
    // dialog leans on the lib's "defined-keys-only" guarantee instead of
    // re-writing every column on every save.
    const patch: UpdateMemberPatch = {};
    if (name !== props.member.name) patch.name = name;
    if (phone !== props.member.phone) patch.phone = phone;
    const trimmedEmail = email.trim() || null;
    if (trimmedEmail !== (props.member.email ?? null)) patch.email = trimmedEmail;
    if (joinedOn !== props.member.joined_on) patch.joinedOn = joinedOn;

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

    const result = await updateMember(props.member.id, patch);
    setSubmitting(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    props.onUpdated(result.data);
    toast({
      variant: 'success',
      title: 'Member updated',
      description: `${result.data.name}'s details are saved.`,
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit member' : 'Add member'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Update this member’s details. Only changed fields are saved.'
              : 'Add a member to your gym. You can assign a plan and expiry later.'}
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
          <FormField id="member-name" label="Name" required>
            <Input
              id="member-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              autoCapitalize="words"
              sz="lg"
              required
            />
          </FormField>
          <FormField
            id="member-phone"
            label="Phone"
            required
            hint="10-digit Indian number — we'll add +91 automatically."
          >
            <Input
              id="member-phone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              autoComplete="tel"
              sz="lg"
              required
            />
          </FormField>
          <FormField id="member-email" label="Email" hint="Optional.">
            <Input
              id="member-email"
              type="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              autoCapitalize="off"
              sz="lg"
            />
          </FormField>
          <FormField id="member-joined-on" label="Joined on" required>
            <Input
              id="member-joined-on"
              type="date"
              value={joinedOn}
              onChange={(e) => setJoinedOn(e.target.value)}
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
              {isEdit ? 'Save changes' : 'Add member'}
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
