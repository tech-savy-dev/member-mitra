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
import { deleteMember } from '../../lib/members';
import type { Member } from '../../types/models';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  member: Member;
  onDeleted: (memberId: string) => void;
};

export default function MemberDeleteDialog({ open, onOpenChange, member, onDeleted }: Props) {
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
    const result = await deleteMember(member.id);
    setSubmitting(false);

    if (result.ok) {
      onDeleted(member.id);
      toast({
        variant: 'success',
        title: 'Member deleted',
        description: `${member.name} was removed from your gym.`,
      });
      onOpenChange(false);
      return;
    }

    // RLS-hidden or already-gone -- treat as effectively deleted from the
    // owner's perspective. Close + drop the row + warn rather than blocking.
    if (result.error.code === 'not_found') {
      onDeleted(member.id);
      toast({
        variant: 'warning',
        title: 'Already gone',
        description: `${member.name} was already deleted.`,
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
          <DialogTitle>Delete {member.name}?</DialogTitle>
          <DialogDescription>
            This permanently removes the member ({member.phone}) and their history.
            This action cannot be undone.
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
            Delete member
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
