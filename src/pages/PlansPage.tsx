import { CreditCard, Plus } from 'lucide-react';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageHeader from '../components/layout/PageHeader';
import { Button, Card } from '../components/ui';

export default function PlansPage() {
  return (
    <>
      <PageHeader
        title="Plans"
        description="Define membership tiers — Monthly, Quarterly, Yearly — and their pricing."
        actions={
          <Button disabled>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New plan
          </Button>
        }
      />
      <Card>
        <PageEmptyState
          icon={CreditCard}
          title="Plans shipping in step 3"
          description="Set duration in days and a price in INR; assigned plans drive automatic expiry-date calculations on each member."
        />
      </Card>
    </>
  );
}
