import { Bell } from 'lucide-react';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageHeader from '../components/layout/PageHeader';
import { Card } from '../components/ui';

export default function RemindersPage() {
  return (
    <>
      <PageHeader
        title="Reminders"
        description="WhatsApp templates and the daily cron that nudges expiring members."
      />
      <Card>
        <PageEmptyState
          icon={Bell}
          title="Reminders shipping in step 5"
          description="An edge function will scan expiring memberships daily and dispatch WhatsApp templates via AiSensy / Interakt."
        />
      </Card>
    </>
  );
}
