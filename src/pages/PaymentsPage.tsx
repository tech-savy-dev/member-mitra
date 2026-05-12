import { IndianRupee } from 'lucide-react';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageHeader from '../components/layout/PageHeader';
import { Card } from '../components/ui';

export default function PaymentsPage() {
  return (
    <>
      <PageHeader
        title="Payments"
        description="Razorpay collections, reconciliation, and member-level history."
      />
      <Card>
        <PageEmptyState
          icon={IndianRupee}
          title="Payments shipping in step 7"
          description="Razorpay payment links are generated in step 6; this view appears after webhooks land in step 7."
        />
      </Card>
    </>
  );
}
