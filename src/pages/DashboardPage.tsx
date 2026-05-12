// Authenticated home. Wrapped by AppShell at the route layer, so this file
// renders only the page-specific content.

import { Activity, AlertCircle, Clock, IndianRupee, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageHeader from '../components/layout/PageHeader';
import StatCard from '../components/StatCard';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui';
import { useAuth } from '../hooks/useAuth';

export default function DashboardPage() {
  const auth = useAuth();
  if (auth.status !== 'authenticated') return null;

  const firstName = auth.profile.full_name.split(' ')[0];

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
        <StatCard label="Active members" value="0" icon={Users} tone="primary" />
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
