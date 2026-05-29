// Settings → Team card. Combines:
//
//   * Invite form (email + role + full name) → invite-user Edge fn.
//   * Team list with inline role change + remove for non-self rows.
//
// Visibility is gated by settings.inviteUsers at the SettingsPage
// level (only owners reach /settings). The card itself ALSO calls
// useHasPermission so a manager who somehow lands here gets a clean
// "ask the owner" empty state instead of seeing controls they
// can't use.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Mail, Trash2, UserPlus, Users } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
  useToast,
} from '../ui';
import { useAuth } from '../../hooks/useAuth';
import { useHasPermission } from '../../hooks/useHasPermission';
import { PERMISSIONS, ROLES, type Role } from '../../lib/permissions';
import { inviteUser } from '../../lib/invites';
import {
  listTeam,
  removeTeammate,
  updateTeamRole,
} from '../../lib/profiles';
import type { Profile } from '../../types/models';

type TeamState =
  | { kind: 'loading' }
  | { kind: 'loaded'; team: Profile[] }
  | { kind: 'error'; message: string };

const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner',
  manager: 'Manager',
  staff: 'Staff',
};

export default function TeamCard() {
  const auth = useAuth();
  const canInvite = useHasPermission(PERMISSIONS.SettingsInviteUsers);
  const { toast } = useToast();

  const [state, setState] = useState<TeamState>({ kind: 'loading' });
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<Role>('staff');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    const r = await listTeam();
    if (r.ok) setState({ kind: 'loaded', team: r.data });
    else setState({ kind: 'error', message: r.error.message });
  }, []);

  useEffect(() => {
    if (auth.status !== 'authenticated' || !canInvite) return;
    void load();
  }, [auth.status, canInvite, load]);

  const selfId = auth.status === 'authenticated' ? auth.profile.id : null;

  const ownerCount = useMemo(() => {
    if (state.kind !== 'loaded') return 0;
    return state.team.filter((p) => p.role === 'owner').length;
  }, [state]);

  if (!canInvite) {
    return (
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            Team
          </CardTitle>
          <CardDescription>
            Only the gym owner can invite or change teammates. Reach out to
            your owner if you need to add a teammate.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  async function handleInvite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmedEmail = email.trim();
    const trimmedName = fullName.trim();
    if (!trimmedEmail || !trimmedName) return;

    setSubmitting(true);
    const r = await inviteUser({
      email: trimmedEmail,
      role,
      fullName: trimmedName,
    });
    setSubmitting(false);

    if (!r.ok) {
      toast({
        variant: 'danger',
        title: "Couldn't send invite",
        description: r.error.message,
      });
      return;
    }
    toast({
      variant: 'success',
      title: 'Invite sent',
      description: `${trimmedEmail} will get a magic-link email to join as ${ROLE_LABEL[role]}.`,
    });
    setEmail('');
    setFullName('');
    setRole('staff');
    // The invitee won't appear in `team` until they accept the email and
    // the signup trigger creates their profile. Don't refetch -- the list
    // is unchanged.
  }

  async function handleRoleChange(profile: Profile, next: Role) {
    if (profile.role === next) return;
    setBusyId(profile.id);
    const r = await updateTeamRole(profile.id, next);
    setBusyId(null);
    if (!r.ok) {
      toast({
        variant: 'danger',
        title: "Couldn't change role",
        description: r.error.message,
      });
      return;
    }
    toast({
      variant: 'success',
      title: `Updated ${profile.full_name}`,
      description: `Now ${ROLE_LABEL[next]}.`,
    });
    void load();
  }

  async function handleRemove(profile: Profile) {
    const ok = window.confirm(
      `Remove ${profile.full_name} from this gym? They'll lose access immediately.`,
    );
    if (!ok) return;
    setBusyId(profile.id);
    const r = await removeTeammate(profile.id);
    setBusyId(null);
    if (!r.ok) {
      toast({
        variant: 'danger',
        title: "Couldn't remove teammate",
        description: r.error.message,
      });
      return;
    }
    toast({
      variant: 'success',
      title: `Removed ${profile.full_name}`,
    });
    void load();
  }

  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          Team
        </CardTitle>
        <CardDescription>
          Invite managers (full ops, no money) and staff (front desk, cash + links).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6 pb-8">
        {/* Invite form */}
        <form
          onSubmit={handleInvite}
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_0.7fr_auto] lg:items-end"
        >
          <div className="space-y-1.5">
            <label htmlFor="team-invite-email" className="block text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Email
            </label>
            <Input
              id="team-invite-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              placeholder="teammate@gym.in"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              disabled={submitting}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="team-invite-name" className="block text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Full name
            </label>
            <Input
              id="team-invite-name"
              type="text"
              autoComplete="off"
              placeholder="Rohan Sharma"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              disabled={submitting}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="team-invite-role" className="block text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Role
            </label>
            <Select
              id="team-invite-role"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              disabled={submitting}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>{ROLE_LABEL[r]}</option>
              ))}
            </Select>
          </div>
          <Button type="submit" loading={submitting}>
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Send invite
          </Button>
        </form>

        {/* Team list */}
        <div>
          <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
            Current teammates
          </div>
          {state.kind === 'loading' && (
            <p className="text-sm text-neutral-500 dark:text-neutral-400">Loading team…</p>
          )}
          {state.kind === 'error' && (
            <p className="text-sm text-rose-600 dark:text-rose-400">
              Couldn't load team: {state.message}
            </p>
          )}
          {state.kind === 'loaded' && state.team.length === 0 && (
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              No teammates yet. Use the form above to send an invite.
            </p>
          )}
          {state.kind === 'loaded' && state.team.length > 0 && (
            <ul role="list" className="divide-y divide-stone-100 rounded-lg border border-stone-200 dark:divide-neutral-800 dark:border-neutral-800">
              {state.team.map((p) => {
                const isSelf = p.id === selfId;
                const isOnlyOwner = p.role === 'owner' && ownerCount === 1;
                const disabled = busyId === p.id || isSelf;
                return (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-neutral-900 dark:text-neutral-50">
                        {p.full_name}
                        {isSelf && (
                          <span className="ml-2 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                            you
                          </span>
                        )}
                      </p>
                      <p className="truncate text-xs text-neutral-500 dark:text-neutral-400">
                        {ROLE_LABEL[p.role as Role] ?? p.role}
                        {isOnlyOwner && ' · only owner'}
                      </p>
                    </div>
                    <Select
                      aria-label={`Role for ${p.full_name}`}
                      value={p.role}
                      disabled={disabled || isOnlyOwner}
                      onChange={(e) => handleRoleChange(p, e.target.value as Role)}
                      className="w-32"
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                      ))}
                    </Select>
                    {!isSelf && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${p.full_name}`}
                        disabled={busyId === p.id || isOnlyOwner}
                        onClick={() => handleRemove(p)}
                      >
                        <Trash2 className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
