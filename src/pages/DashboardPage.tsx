// Authenticated home. Wrapped by AppShell at the route layer, so this file
// renders only the page-specific content.

import { Activity, AlertCircle, Clock, IndianRupee, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageHeader from '../components/layout/PageHeader';
import StatCard from '../components/StatCard';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { listMembers } from '../lib/members';
import { computeMemberStatus } from '../utils/members';

// Derived status -- never the raw column -- so the dashboard agrees with the
// Members list (which also uses computeMemberStatus). Otherwise a member
// whose plan lapsed overnight still inflates the count until the daily cron
// flips members.status.
type ActiveCountState =
  | { kind: 'loading' }
  | { kind: 'ready'; value: number }
  | { kind: 'error' };

export default function DashboardPage() {
  const auth = useAuth();
  const [activeCount, setActiveCount] = useState<ActiveCountState>({ kind: 'loading' });

  useEffect(() => {
    if (auth.status !== 'authenticated') return;
    let cancelled = false;
    void (async () => {
      const result = await listMembers();
      if (cancelled) return;
      if (result.ok) {
        const count = result.data.reduce(
          (n, m) => (computeMemberStatus(m) === 'active' ? n + 1 : n),
          0,
        );
        setActiveCount({ kind: 'ready', value: count });
      } else {
        setActiveCount({ kind: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auth.status]);

  if (auth.status !== 'authenticated') return null;

  const firstName = auth.profile.full_name.split(' ')[0];

  const activeValue =
    activeCount.kind === 'ready'
      ? String(activeCount.value)
      : activeCount.kind === 'loading'
        ? '…'
        : '—';

  return (
    <>
      <PageHeader
        title={`Welcome back, ${firstName}`}
        description={`Here's how ${auth.gym.name} is doing.`}
      />

      <section
        className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        aria-label="At a glance"
      >
        <StatCard label="Active members" value={activeValue} icon={Users} tone="primary" />
        <StatCard label="Expiring this week" value="0" icon={Clock} tone="warning" />
        <StatCard label="Monthly revenue" value="₹0" icon={IndianRupee} tone="success" />
        <StatCard label="Pending payments" value="₹0" icon={AlertCircle} tone="danger" />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Recent activity</CardTitle>
          <CardDescription>
            Member changes, payments, and reminder logs will appear here.
          </CardDescription>
        </CardHeader>
        <CardContent className="pb-8">
          <PageEmptyState
            icon={Activity}
            title="No activity yet"
            description="Once you add your first member, you'll see updates here."
            action={
              <Button asChild>
                <Link to="/members">Go to members</Link>
              </Button>
            }
          />
        </CardContent>
      </Card>
    </>
  );
}
