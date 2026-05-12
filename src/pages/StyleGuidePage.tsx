// Visual showcase of every UI primitive that ships in MemberMitra.
// Mounted at /style-guide. Use this page as the single reference when you need
// to see how a component looks across light + dark mode and three viewports.

import {
  AlertCircle,
  CalendarDays,
  Clock,
  IndianRupee,
  type LucideIcon,
  Plus,
  Search,
  Users,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  initialsFromName,
  Input,
  Select,
  Skeleton,
  type SortDirection,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  ThemeToggle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useToast,
} from '../components/ui';
import Logo from '../components/Logo';
import { cn } from '../lib/cn';

type Member = {
  name: string;
  phone: string;
  plan: 'Monthly' | 'Quarterly' | 'Yearly';
  status: 'active' | 'expiring' | 'expired';
  expires: string; // YYYY-MM-DD for sortable comparison; rendered as DD/MM/YYYY
};

const MOCK_MEMBERS: Member[] = [
  { name: 'Asha Patel', phone: '+91 98200 14523', plan: 'Yearly', status: 'active', expires: '2027-02-14' },
  { name: 'Vikram Singh', phone: '+91 99003 88210', plan: 'Quarterly', status: 'expiring', expires: '2026-05-13' },
  { name: 'Priya Sharma', phone: '+91 80100 22019', plan: 'Monthly', status: 'expired', expires: '2026-04-20' },
  { name: 'Rohan Mehta', phone: '+91 97400 91102', plan: 'Yearly', status: 'active', expires: '2026-11-09' },
  { name: 'Sneha Reddy', phone: '+91 84210 33098', plan: 'Monthly', status: 'active', expires: '2026-06-01' },
];

const STATUS_BADGE = {
  active: { variant: 'success' as const, label: 'Active' },
  expiring: { variant: 'warning' as const, label: 'Expiring' },
  expired: { variant: 'danger' as const, label: 'Expired' },
};

function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

type AccentTone = 'primary' | 'success' | 'warning' | 'danger';

const accentToneStyles: Record<AccentTone, string> = {
  primary:
    'bg-indigo-50 text-indigo-600 ring-indigo-100 dark:bg-indigo-950 dark:text-indigo-400 dark:ring-indigo-900',
  success:
    'bg-emerald-50 text-emerald-600 ring-emerald-100 dark:bg-emerald-950 dark:text-emerald-400 dark:ring-emerald-900',
  warning:
    'bg-amber-50 text-amber-600 ring-amber-100 dark:bg-amber-950 dark:text-amber-400 dark:ring-amber-900',
  danger:
    'bg-rose-50 text-rose-600 ring-rose-100 dark:bg-rose-950 dark:text-rose-400 dark:ring-rose-900',
};

const deltaToneStyles: Record<'success' | 'warning' | 'neutral', string> = {
  success: 'text-emerald-700 dark:text-emerald-400',
  warning: 'text-amber-700 dark:text-amber-400',
  neutral: 'text-neutral-600 dark:text-neutral-400',
};

function StatCard({
  label,
  value,
  delta,
  icon: Icon,
  accentTone = 'primary',
}: {
  label: string;
  value: string;
  delta?: { value: string; tone: 'success' | 'warning' | 'neutral' };
  icon: LucideIcon;
  accentTone?: AccentTone;
}) {
  return (
    <Card>
      <CardContent className="p-5 pt-5 flex items-start gap-3">
        <div
          className={cn(
            'inline-flex h-9 w-9 items-center justify-center rounded-lg ring-1',
            accentToneStyles[accentTone],
          )}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
            {label}
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
            {value}
          </p>
          {delta && (
            <p className={cn('mt-0.5 text-xs font-medium', deltaToneStyles[delta.tone])}>
              {delta.value}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export default function StyleGuidePage() {
  const { toast } = useToast();
  const [sortKey, setSortKey] = useState<'name' | 'expires'>('name');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');

  function toggleSort(key: 'name' | 'expires') {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
      return;
    }
    setSortDir(sortDir === 'asc' ? 'desc' : sortDir === 'desc' ? null : 'asc');
  }

  const sortedMembers = useMemo(() => {
    if (!sortDir) return MOCK_MEMBERS;
    const copy = [...MOCK_MEMBERS];
    copy.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av < bv) return sortDir === 'asc' ? -1 : 1;
      if (av > bv) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
    return copy;
  }, [sortKey, sortDir]);

  return (
    <div className="min-h-screen bg-stone-50 text-neutral-950 dark:bg-neutral-950 dark:text-neutral-50">
      {/* Top bar */}
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-white/80 backdrop-blur supports-[backdrop-filter]:bg-white/70 dark:border-neutral-800 dark:bg-neutral-900/80 dark:supports-[backdrop-filter]:bg-neutral-900/70">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2 min-w-0">
            <Logo className="h-7 w-7" />
            <span className="text-base font-semibold tracking-tight truncate">MemberMitra</span>
            <Badge variant="primary" className="ml-1 hidden sm:inline-flex">
              Style guide
            </Badge>
          </div>
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Search">
                  <Search className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent sideOffset={6}>Search ⌘ K</TooltipContent>
            </Tooltip>
            <ThemeToggle />
            <Avatar className="ml-1 h-8 w-8">
              <AvatarFallback className="bg-indigo-600 text-white text-xs">
                {initialsFromName('Style Guide')}
              </AvatarFallback>
            </Avatar>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-12 px-4 py-8 sm:px-6 sm:py-10">
        {/* Hero */}
        <section className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Design system showcase
          </h1>
          <p className="max-w-2xl text-sm text-neutral-600 dark:text-neutral-400 sm:text-base">
            Every primitive that ships in MemberMitra, on one page. Resize the
            browser or click the moon in the top-right to see dark mode.
          </p>
        </section>

        {/* Stat cards */}
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Active members"
            value="142"
            delta={{ value: '+12 this week', tone: 'success' }}
            icon={Users}
          />
          <StatCard
            label="Expiring this week"
            value="8"
            delta={{ value: 'Needs follow-up', tone: 'warning' }}
            icon={Clock}
            accentTone="warning"
          />
          <StatCard
            label="Monthly revenue"
            value="₹2,18,400"
            delta={{ value: '+8.4% MoM', tone: 'success' }}
            icon={IndianRupee}
            accentTone="success"
          />
          <StatCard
            label="Pending payments"
            value="₹38,200"
            delta={{ value: '5 members', tone: 'neutral' }}
            icon={AlertCircle}
            accentTone="danger"
          />
        </section>

        {/* Members table */}
        <section>
          <Card>
            <CardHeader className="flex-row items-start justify-between gap-3 sm:items-center">
              <div className="min-w-0">
                <CardTitle>Members</CardTitle>
                <CardDescription>
                  Sortable preview — click name or expires to sort.
                </CardDescription>
              </div>
              <Button size="sm">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add member
              </Button>
            </CardHeader>
            <CardContent className="px-0 pb-0">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead
                      sortDirection={sortKey === 'name' ? sortDir : null}
                      onSort={() => toggleSort('name')}
                    >
                      Member
                    </TableHead>
                    <TableHead className="hidden sm:table-cell">Plan</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead
                      className="hidden sm:table-cell"
                      sortDirection={sortKey === 'expires' ? sortDir : null}
                      onSort={() => toggleSort('expires')}
                    >
                      Expires
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sortedMembers.map((m) => {
                    const badge = STATUS_BADGE[m.status];
                    return (
                      <TableRow key={m.name}>
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <Avatar className="h-9 w-9">
                              <AvatarFallback className="text-xs">
                                {initialsFromName(m.name)}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <p className="font-medium text-neutral-950 dark:text-neutral-50">
                                {m.name}
                              </p>
                              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                                {m.phone}
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell">{m.plan}</TableCell>
                        <TableCell>
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell font-mono text-xs">
                          {formatDate(m.expires)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </section>

        {/* Buttons + empty state */}
        <section className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Buttons</CardTitle>
              <CardDescription>4 variants × 3 sizes + icon, loading, disabled.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button>Primary</Button>
                <Button variant="secondary">Secondary</Button>
                <Button variant="ghost">Ghost</Button>
                <Button variant="destructive">Destructive</Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm">Small</Button>
                <Button size="md">Medium</Button>
                <Button size="lg">Large</Button>
                <Button size="icon" variant="secondary" aria-label="Add">
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button loading>Saving</Button>
                <Button variant="secondary" loading>
                  Loading
                </Button>
                <Button disabled>Disabled</Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Empty state</CardTitle>
              <CardDescription>Pattern for "nothing here yet".</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg border border-dashed border-stone-300 p-6 text-center dark:border-neutral-700">
                <div className="mx-auto mb-3 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100 dark:bg-indigo-950 dark:text-indigo-400 dark:ring-indigo-900">
                  <CalendarDays className="h-5 w-5" />
                </div>
                <h4 className="text-sm font-semibold tracking-tight">No upcoming renewals</h4>
                <p className="mx-auto mt-1 max-w-xs text-xs text-neutral-600 dark:text-neutral-400">
                  Reminders fire 7 days before each plan ends.
                </p>
                <Button size="sm" variant="secondary" className="mt-3">
                  Configure reminders
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>

        {/* Forms + Badges/Dialog/Toast */}
        <section className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Form fields</CardTitle>
              <CardDescription>Inputs, selects, textarea with error state.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="sg-name">
                  Member name
                </label>
                <Input id="sg-name" placeholder="Asha Patel" autoComplete="off" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="sg-phone">
                  Phone
                </label>
                <Input
                  id="sg-phone"
                  type="tel"
                  inputMode="tel"
                  placeholder="+91 98000 00000"
                  autoComplete="off"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="sg-plan">
                  Plan
                </label>
                <Select id="sg-plan" defaultValue="monthly">
                  <option value="monthly">Monthly · ₹1,500</option>
                  <option value="quarterly">Quarterly · ₹4,200</option>
                  <option value="yearly">Yearly · ₹14,000</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="sg-notes">
                  Notes
                </label>
                <Textarea id="sg-notes" placeholder="Optional notes about the member" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-rose-700 dark:text-rose-400" htmlFor="sg-email-error">
                  Email
                </label>
                <Input id="sg-email-error" type="email" defaultValue="not-an-email" error />
                <p className="text-xs text-rose-600 dark:text-rose-400">Email looks invalid.</p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Badges, dialogs, toasts</CardTitle>
              <CardDescription>Status colors and feedback patterns.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  Badges
                </p>
                <div className="flex flex-wrap gap-2">
                  <Badge>Neutral</Badge>
                  <Badge variant="primary">Primary</Badge>
                  <Badge variant="accent">New</Badge>
                  <Badge variant="success">Active</Badge>
                  <Badge variant="warning">Expiring</Badge>
                  <Badge variant="danger">Expired</Badge>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  Confirmation dialog
                </p>
                <Dialog>
                  <DialogTrigger asChild>
                    <Button variant="destructive" size="sm">
                      Delete member…
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Delete Asha Patel?</DialogTitle>
                      <DialogDescription>
                        This removes the member's record and cancels future reminders. Past
                        payments stay intact for reporting. This cannot be undone.
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <DialogClose asChild>
                        <Button variant="secondary">Cancel</Button>
                      </DialogClose>
                      <Button variant="destructive">Yes, delete</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  Toasts
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      toast({
                        variant: 'success',
                        title: 'Member added',
                        description: 'Asha Patel is now active on the Monthly plan.',
                      })
                    }
                  >
                    Success
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      toast({
                        variant: 'warning',
                        title: 'Plan expiring soon',
                        description: "Vikram Singh's plan ends in 3 days.",
                      })
                    }
                  >
                    Warning
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      toast({
                        variant: 'danger',
                        title: 'Payment failed',
                        description: 'Razorpay returned: insufficient funds.',
                      })
                    }
                  >
                    Danger
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      toast({
                        variant: 'info',
                        title: 'Reminders sent',
                        description: '7 WhatsApp reminders queued.',
                      })
                    }
                  >
                    Info
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </section>

        {/* Skeleton loading */}
        <section>
          <Card>
            <CardHeader>
              <CardTitle>Loading skeletons</CardTitle>
              <CardDescription>
                Use the shape of the final content. Never a full-screen spinner.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-3">
                <Skeleton className="h-10 w-10 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-1/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
              <div className="space-y-2">
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-3 w-2/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </CardContent>
          </Card>
        </section>
      </main>
    </div>
  );
}
