import { Building2, LogOut } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PageHeader from '../components/layout/PageHeader';
import PageShell from '../components/layout/PageShell';
import OwnerPhoneCard from '../components/settings/OwnerPhoneCard';
import TeamCard from '../components/settings/TeamCard';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { signOut } from '../lib/auth';

export default function SettingsPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  if (auth.status !== 'authenticated') return null;

  async function handleSignOut() {
    setSigningOut(true);
    await signOut();
    navigate('/login', { replace: true });
  }

  const header = (
    <PageHeader
      title="Settings"
      description="Gym profile, billing, integrations. Most of these arrive in later steps."
    />
  );

  return (
    <PageShell header={header}>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              Gym profile
            </CardTitle>
            <CardDescription>Read-only for now. Editing lands in a later step.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pb-8">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                Gym name
              </p>
              <p className="mt-0.5 text-sm font-medium">{auth.gym.name}</p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                Owner
              </p>
              <p className="mt-0.5 text-sm font-medium">{auth.profile.full_name}</p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                Email
              </p>
              <p className="mt-0.5 text-sm font-mono">{auth.gym.owner_email}</p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                Plan
              </p>
              <p className="mt-0.5 text-sm font-medium capitalize">{auth.gym.plan_type}</p>
            </div>
          </CardContent>
        </Card>

        <OwnerPhoneCard gym={auth.gym} />

        <TeamCard />

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <LogOut className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
              Session
            </CardTitle>
            <CardDescription>End this session and return to the login screen.</CardDescription>
          </CardHeader>
          <CardContent className="pb-8">
            <Button
              variant="destructive"
              loading={signingOut}
              onClick={handleSignOut}
              className="w-auto"
            >
              Sign out
            </Button>
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
