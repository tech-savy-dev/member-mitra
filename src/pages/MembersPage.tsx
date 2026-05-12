import { Plus, Users } from 'lucide-react';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageHeader from '../components/layout/PageHeader';
import { Button, Card } from '../components/ui';

export default function MembersPage() {
  return (
    <>
      <PageHeader
        title="Members"
        description="Track and manage your gym's members."
        actions={
          <Button disabled>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add member
          </Button>
        }
      />
      <Card>
        <PageEmptyState
          icon={Users}
          title="Members shipping in step 2"
          description="Add, edit, and delete members with phone numbers, expiry dates, and plan assignments. The full table view lands next."
        />
      </Card>
    </>
  );
}
