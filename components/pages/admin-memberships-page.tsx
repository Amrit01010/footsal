'use client';

import { useMemo, useState } from 'react';
import { Pencil, Plus, Power, RefreshCw, Search } from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { DateInput } from '@astryxdesign/core/DateInput';
import { type ISODateString } from '@astryxdesign/core/Calendar';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import {
  cancelUnpaidMembership,
  createMembership,
  createMembershipPlan,
  getMembershipDetail,
  markMembershipPaid,
  renewMembership,
  toggleMembershipPlanActive,
  updateMembershipPlan,
  type MembershipHourLedgerRecord,
  type MembershipPaymentMethod,
  type MembershipPaymentRecord,
  type MembershipPaymentStatus,
  type MembershipPlanRecord,
  type MembershipRecord,
} from '../../src/lib/admin-server';
import {
  formatPaymentMethod,
  validatePaymentReference,
} from '../../src/lib/booking-helpers';
import { clearCustomerSearchCache } from '../../src/lib/customer-search-cache';
import {
  getMembershipLifecycleStatus,
  getTodayIsoDate,
  getUsableMembershipHours,
  MEMBERSHIP_PAYMENT_METHOD_OPTIONS,
  type MembershipLifecycleStatus,
} from '../../src/lib/membership-helpers';

type PlanRow = Record<string, unknown> & MembershipPlanRecord;
type MemberRow = Record<string, unknown> & MembershipRecord;
type MemberStatusFilter = 'all' | MembershipLifecycleStatus;

const MEMBER_STATUS_FILTER_OPTIONS: Array<{
  value: MemberStatusFilter;
  label: string;
}> = [
  { value: 'all', label: 'All members' },
  { value: 'active', label: 'Active' },
  { value: 'expiring_soon', label: 'Expiring soon (7 days)' },
  { value: 'expired', label: 'Expired' },
];

const PAYMENT_STATUS_OPTIONS: Array<{
  value: MembershipPaymentStatus;
  label: string;
}> = [
  { value: 'paid', label: 'Paid' },
  { value: 'unpaid', label: 'Unpaid' },
];

function getLifecycleBadge(status: MembershipLifecycleStatus) {
  if (status === 'expired') {
    return { label: 'Expired', variant: 'error' as const };
  }
  if (status === 'expiring_soon') {
    return { label: 'Expiring soon', variant: 'warning' as const };
  }
  return { label: 'Active', variant: 'success' as const };
}

function getLedgerBadge(eventType: MembershipHourLedgerRecord['event_type']) {
  if (eventType === 'used') {
    return { label: 'Used', variant: 'neutral' as const };
  }
  if (eventType === 'returned') {
    return { label: 'Returned', variant: 'warning' as const };
  }
  if (eventType === 'expired') {
    return { label: 'Expired', variant: 'error' as const };
  }
  if (eventType === 'cancelled') {
    return { label: 'Cancelled', variant: 'error' as const };
  }
  if (eventType === 'renewed') {
    return { label: 'Renewed', variant: 'success' as const };
  }
  return { label: 'Added', variant: 'success' as const };
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export interface AdminMembershipsPageProps {
  initialPlans: MembershipPlanRecord[];
  initialMemberships: MembershipRecord[];
}

export function AdminMembershipsPage({
  initialPlans,
  initialMemberships,
}: AdminMembershipsPageProps) {
  const showToast = useToast();
  const [activeTab, setActiveTab] = useState<'members' | 'plans'>('members');
  const [plans, setPlans] = useState<MembershipPlanRecord[]>(initialPlans);
  const [memberships, setMemberships] =
    useState<MembershipRecord[]>(initialMemberships);

  // Members list search & filter
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<MemberStatusFilter>('all');

  // Add member modal state
  const [isAddMemberOpen, setIsAddMemberOpen] = useState(false);
  const [memberName, setMemberName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [memberPhone, setMemberPhone] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [startDate, setStartDate] = useState<string>(getTodayIsoDate());
  const [memberPaymentMethod, setMemberPaymentMethod] =
    useState<MembershipPaymentMethod>('cash');
  const [memberPaymentStatus, setMemberPaymentStatus] =
    useState<MembershipPaymentStatus>('unpaid');
  const [memberPaymentRef, setMemberPaymentRef] = useState('');
  const [addMemberError, setAddMemberError] = useState<string | null>(null);
  const [isSavingMember, setIsSavingMember] = useState(false);

  // Member detail modal state
  const [selectedMember, setSelectedMember] = useState<MembershipRecord | null>(
    null,
  );
  const [detailPayments, setDetailPayments] = useState<
    MembershipPaymentRecord[]
  >([]);
  const [detailLedger, setDetailLedger] = useState<
    MembershipHourLedgerRecord[]
  >([]);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Renew modal state
  const [isRenewOpen, setIsRenewOpen] = useState(false);
  const [renewPlanId, setRenewPlanId] = useState<string>('');
  const [renewPaymentMethod, setRenewPaymentMethod] =
    useState<MembershipPaymentMethod>('cash');
  const [renewPaymentStatus, setRenewPaymentStatus] =
    useState<MembershipPaymentStatus>('unpaid');
  const [renewPaymentRef, setRenewPaymentRef] = useState('');
  const [renewError, setRenewError] = useState<string | null>(null);
  const [isRenewing, setIsRenewing] = useState(false);

  // Mark as paid modal state
  const [isMarkPaidOpen, setIsMarkPaidOpen] = useState(false);
  const [markPaidMethod, setMarkPaidMethod] =
    useState<MembershipPaymentMethod>('cash');
  const [markPaidRef, setMarkPaidRef] = useState('');
  const [markPaidError, setMarkPaidError] = useState<string | null>(null);
  const [isMarkingPaid, setIsMarkingPaid] = useState(false);

  // Cancel unpaid modal state
  const [isCancelUnpaidOpen, setIsCancelUnpaidOpen] = useState(false);
  const [isCancellingUnpaid, setIsCancellingUnpaid] = useState(false);

  // Plan modal state
  const [isPlanModalOpen, setIsPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<MembershipPlanRecord | null>(
    null,
  );
  const [planName, setPlanName] = useState('');
  const [planPrice, setPlanPrice] = useState<number>(0);
  const [planHours, setPlanHours] = useState<number>(10);
  const [planValidityDays, setPlanValidityDays] = useState<number>(30);
  const [planIsActive, setPlanIsActive] = useState(true);
  const [planError, setPlanError] = useState<string | null>(null);
  const [isSavingPlan, setIsSavingPlan] = useState(false);
  const [planToDeactivate, setPlanToDeactivate] =
    useState<MembershipPlanRecord | null>(null);
  const [isTogglingPlanId, setIsTogglingPlanId] = useState<number | null>(null);

  const activePlans = useMemo(
    () => plans.filter((p) => p.is_active),
    [plans],
  );

  const activePlanOptions = useMemo(
    () =>
      activePlans.map((p) => ({
        value: String(p.id),
        label: `${p.name} — Rs. ${p.price_npr.toLocaleString()} (${p.included_hours}h / ${p.validity_days}d)`,
      })),
    [activePlans],
  );

  const todayIso = getTodayIsoDate();

  const filteredMemberships = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memberships.filter((m) => {
      const lifecycle = getMembershipLifecycleStatus(m.expiry_date, todayIso);
      if (statusFilter !== 'all' && lifecycle !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        m.member_name.toLowerCase().includes(q) ||
        m.contact_person.toLowerCase().includes(q) ||
        m.phone.toLowerCase().includes(q)
      );
    });
  }, [memberships, searchQuery, statusFilter, todayIso]);

  const openAddMember = () => {
    setMemberName('');
    setContactPerson('');
    setMemberPhone('');
    setSelectedPlanId(activePlans[0] ? String(activePlans[0].id) : '');
    setStartDate(getTodayIsoDate());
    setMemberPaymentMethod('cash');
    setMemberPaymentStatus('unpaid');
    setMemberPaymentRef('');
    setAddMemberError(null);
    setIsAddMemberOpen(true);
  };

  const handleCreateMember = async () => {
    if (!memberName.trim()) {
      setAddMemberError('Player or team name is required.');
      return;
    }
    if (!memberPhone.trim()) {
      setAddMemberError('Phone number is required.');
      return;
    }
    const planIdNum = Number(selectedPlanId);
    if (!planIdNum) {
      setAddMemberError('Please select an active membership plan.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      setAddMemberError('Start date must be valid.');
      return;
    }
    const refError = validatePaymentReference(
      memberPaymentMethod,
      memberPaymentRef,
      memberPaymentStatus === 'paid',
    );
    if (refError) {
      setAddMemberError(refError);
      return;
    }

    setAddMemberError(null);
    setIsSavingMember(true);
    try {
      const created = await createMembership({
        data: {
          member_name: memberName.trim(),
          contact_person: contactPerson.trim(),
          phone: memberPhone.trim(),
          plan_id: planIdNum,
          start_date: startDate,
          payment_method: memberPaymentMethod,
          payment_status: memberPaymentStatus,
          payment_reference: memberPaymentRef.trim() || undefined,
        },
      });
      setMemberships((prev) => [created, ...prev]);
      clearCustomerSearchCache();
      setIsAddMemberOpen(false);
      showToast({
        body: `Added member "${created.member_name}".`,
        uniqueID: `member-created-${created.id}`,
      });
    } catch (err) {
      setAddMemberError(
        err instanceof Error ? err.message : 'Could not create membership.',
      );
    } finally {
      setIsSavingMember(false);
    }
  };

  const openMemberDetail = async (member: MembershipRecord) => {
    setSelectedMember(member);
    setDetailPayments([]);
    setDetailLedger([]);
    setDetailError(null);
    setIsLoadingDetail(true);
    try {
      const detail = await getMembershipDetail({ data: { id: member.id } });
      setSelectedMember(detail.membership);
      setDetailPayments(detail.payments);
      setDetailLedger(detail.ledger);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Failed to load member history.',
      );
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const openRenewModal = () => {
    if (!selectedMember) return;
    const preferredPlan =
      activePlans.find((p) => p.id === selectedMember.plan_id) ??
      activePlans[0];
    setRenewPlanId(preferredPlan ? String(preferredPlan.id) : '');
    setRenewPaymentMethod('cash');
    setRenewPaymentStatus('unpaid');
    setRenewPaymentRef('');
    setRenewError(null);
    setIsRenewOpen(true);
  };

  const handleRenew = async () => {
    if (!selectedMember) return;
    const planIdNum = Number(renewPlanId);
    if (!planIdNum) {
      setRenewError('Please select an active membership plan.');
      return;
    }
    const refError = validatePaymentReference(
      renewPaymentMethod,
      renewPaymentRef,
      renewPaymentStatus === 'paid',
    );
    if (refError) {
      setRenewError(refError);
      return;
    }

    setRenewError(null);
    setIsRenewing(true);
    try {
      const result = await renewMembership({
        data: {
          membership_id: selectedMember.id,
          plan_id: planIdNum,
          payment_method: renewPaymentMethod,
          payment_status: renewPaymentStatus,
          payment_reference: renewPaymentRef.trim() || undefined,
        },
      });
      setSelectedMember(result.membership);
      setDetailPayments(result.payments);
      setDetailLedger(result.ledger);
      setMemberships((prev) =>
        prev.map((m) =>
          m.id === result.membership.id ? result.membership : m,
        ),
      );
      clearCustomerSearchCache();
      setIsRenewOpen(false);
      showToast({
        body: `Renewed "${result.membership.member_name}" until ${result.membership.expiry_date}.`,
        uniqueID: `member-renewed-${result.membership.id}`,
      });
    } catch (err) {
      setRenewError(
        err instanceof Error ? err.message : 'Failed to renew membership.',
      );
    } finally {
      setIsRenewing(false);
    }
  };

  const openMarkPaidModal = () => {
    setMarkPaidMethod('cash');
    setMarkPaidRef('');
    setMarkPaidError(null);
    setIsMarkPaidOpen(true);
  };

  const handleMarkPaid = async () => {
    if (!selectedMember) return;
    const refErr = validatePaymentReference(markPaidMethod, markPaidRef, true);
    if (refErr) {
      setMarkPaidError(refErr);
      return;
    }
    setMarkPaidError(null);
    setIsMarkingPaid(true);
    try {
      const result = await markMembershipPaid({
        data: {
          membership_id: selectedMember.id,
          payment_method: markPaidMethod,
          payment_reference: markPaidRef.trim() || undefined,
        },
      });
      setSelectedMember(result.membership);
      setDetailPayments(result.payments);
      setDetailLedger(result.ledger);
      setMemberships((prev) =>
        prev.map((m) =>
          m.id === result.membership.id ? result.membership : m,
        ),
      );
      clearCustomerSearchCache();
      setIsMarkPaidOpen(false);
      showToast({
        body: `Marked "${result.membership.member_name}" as paid.`,
        uniqueID: `member-paid-${result.membership.id}`,
      });
    } catch (err) {
      setMarkPaidError(
        err instanceof Error ? err.message : 'Failed to mark membership paid.',
      );
    } finally {
      setIsMarkingPaid(false);
    }
  };

  const handleCancelUnpaid = async () => {
    if (!selectedMember) return;
    setIsCancellingUnpaid(true);
    try {
      const result = await cancelUnpaidMembership({
        data: { membership_id: selectedMember.id },
      });
      setSelectedMember(result.membership);
      setDetailPayments(result.payments);
      setDetailLedger(result.ledger);
      setMemberships((prev) =>
        prev.map((m) =>
          m.id === result.membership.id ? result.membership : m,
        ),
      );
      clearCustomerSearchCache();
      setIsCancelUnpaidOpen(false);
      showToast({
        body:
          selectedMember.unpaid_kind === 'renewal'
            ? `Cancelled unpaid renewal for "${result.membership.member_name}".`
            : `Deactivated unpaid sign-up for "${result.membership.member_name}".`,
        uniqueID: `member-cancel-unpaid-${result.membership.id}`,
      });
    } catch (err) {
      showToast({
        body:
          err instanceof Error
            ? err.message
            : 'Failed to cancel unpaid membership.',
        type: 'error',
        uniqueID: `member-cancel-unpaid-err-${selectedMember.id}`,
      });
    } finally {
      setIsCancellingUnpaid(false);
    }
  };

  const openCreatePlan = () => {
    setEditingPlan(null);
    setPlanName('');
    setPlanPrice(5000);
    setPlanHours(10);
    setPlanValidityDays(30);
    setPlanIsActive(true);
    setPlanError(null);
    setIsPlanModalOpen(true);
  };

  const openEditPlan = (plan: MembershipPlanRecord) => {
    setEditingPlan(plan);
    setPlanName(plan.name);
    setPlanPrice(plan.price_npr);
    setPlanHours(plan.included_hours);
    setPlanValidityDays(plan.validity_days);
    setPlanIsActive(plan.is_active);
    setPlanError(null);
    setIsPlanModalOpen(true);
  };

  const handleSavePlan = async () => {
    const trimmedName = planName.trim();
    if (!trimmedName) {
      setPlanError('Plan name is required.');
      return;
    }
    if (!Number.isFinite(planPrice) || planPrice < 0) {
      setPlanError('Price must be Rs. 0 or more.');
      return;
    }
    if (!Number.isFinite(planHours) || planHours <= 0) {
      setPlanError('Included hours must be greater than 0.');
      return;
    }
    if (!Number.isFinite(planValidityDays) || planValidityDays <= 0) {
      setPlanError('Validity must be at least 1 day.');
      return;
    }

    setPlanError(null);
    setIsSavingPlan(true);
    try {
      if (editingPlan) {
        const updated = await updateMembershipPlan({
          data: {
            id: editingPlan.id,
            name: trimmedName,
            price_npr: Math.round(planPrice),
            included_hours: Math.round(planHours),
            validity_days: Math.round(planValidityDays),
            is_active: planIsActive,
          },
        });
        setPlans((prev) =>
          prev.map((p) => (p.id === updated.id ? updated : p)),
        );
        showToast({
          body: `Updated plan "${updated.name}".`,
          uniqueID: `plan-updated-${updated.id}`,
        });
      } else {
        const created = await createMembershipPlan({
          data: {
            name: trimmedName,
            price_npr: Math.round(planPrice),
            included_hours: Math.round(planHours),
            validity_days: Math.round(planValidityDays),
            is_active: planIsActive,
          },
        });
        setPlans((prev) => [created, ...prev]);
        showToast({
          body: `Created plan "${created.name}".`,
          uniqueID: `plan-created-${created.id}`,
        });
      }
      setIsPlanModalOpen(false);
    } catch (err) {
      setPlanError(
        err instanceof Error ? err.message : 'Failed to save membership plan.',
      );
    } finally {
      setIsSavingPlan(false);
    }
  };

  const handleTogglePlan = async (
    plan: MembershipPlanRecord,
    nextActive: boolean,
  ) => {
    setIsTogglingPlanId(plan.id);
    try {
      const updated = await toggleMembershipPlanActive({
        data: { id: plan.id, is_active: nextActive },
      });
      setPlans((prev) =>
        prev.map((p) => (p.id === updated.id ? updated : p)),
      );
      showToast({
        body: nextActive
          ? `Activated "${updated.name}".`
          : `Deactivated "${updated.name}".`,
        uniqueID: `plan-toggled-${updated.id}`,
      });
      setPlanToDeactivate(null);
    } catch (err) {
      showToast({
        body:
          err instanceof Error ? err.message : 'Failed to update plan status.',
        type: 'error',
        uniqueID: `plan-toggle-error-${plan.id}`,
      });
    } finally {
      setIsTogglingPlanId(null);
    }
  };

  const memberColumns: TableColumn<MemberRow>[] = [
    {
      key: 'member_name',
      header: 'Member / Team',
      renderCell: (row) => (
        <VStack gap={0.5}>
          <Text type="body" size="sm" weight="semibold">
            {row.member_name}
          </Text>
          {row.contact_person && (
            <Text type="supporting" color="secondary">
              {row.contact_person}
            </Text>
          )}
        </VStack>
      ),
    },
    {
      key: 'phone',
      header: 'Phone',
      renderCell: (row) => (
        <Text type="body" size="sm">
          {row.phone}
        </Text>
      ),
    },
    {
      key: 'plan_name',
      header: 'Plan',
      renderCell: (row) => (
        <Text type="body" size="sm">
          {row.plan_name}
        </Text>
      ),
    },
    {
      key: 'expiry_date',
      header: 'Valid until',
      renderCell: (row) => (
        <VStack gap={0.5}>
          <Text type="body" size="sm">
            {row.expiry_date}
          </Text>
          <Text type="supporting" color="secondary">
            From {row.start_date}
          </Text>
        </VStack>
      ),
    },
    {
      key: 'hours_remaining',
      header: 'Hours left',
      align: 'end',
      renderCell: (row) => {
        const usable = getUsableMembershipHours(row);
        return (
          <VStack gap={0.5} hAlign="end">
            <Text type="body" size="sm" weight="semibold">
              {usable} paid hrs
            </Text>
            {row.unpaid_hours > 0 && (
              <Text type="supporting" color="secondary">
                +{row.unpaid_hours}h unpaid
              </Text>
            )}
          </VStack>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      renderCell: (row) => {
        if (!row.is_active) {
          return <Badge label="Inactive" variant="neutral" />;
        }
        const badge = getLifecycleBadge(
          getMembershipLifecycleStatus(row.expiry_date, todayIso),
        );
        return <Badge label={badge.label} variant={badge.variant} />;
      },
    },
    {
      key: 'payment_status',
      header: 'Payment',
      renderCell: (row) => (
        <Badge
          label={row.payment_status === 'paid' ? 'Paid' : 'Unpaid'}
          variant={row.payment_status === 'paid' ? 'success' : 'warning'}
        />
      ),
    },
  ];

  const planColumns: TableColumn<PlanRow>[] = [
    {
      key: 'name',
      header: 'Plan name',
      renderCell: (row) => (
        <Text type="body" size="sm" weight="semibold">
          {row.name}
        </Text>
      ),
    },
    {
      key: 'price_npr',
      header: 'Price',
      align: 'end',
      renderCell: (row) => (
        <Text type="body" size="sm" weight="semibold">
          Rs. {row.price_npr.toLocaleString()}
        </Text>
      ),
    },
    {
      key: 'included_hours',
      header: 'Included hours',
      align: 'end',
      renderCell: (row) => (
        <Text type="body" size="sm">
          {row.included_hours} hrs
        </Text>
      ),
    },
    {
      key: 'validity_days',
      header: 'Validity',
      align: 'end',
      renderCell: (row) => (
        <Text type="body" size="sm">
          {row.validity_days} days
        </Text>
      ),
    },
    {
      key: 'is_active',
      header: 'Status',
      renderCell: (row) => (
        <Badge
          label={row.is_active ? 'Active' : 'Inactive'}
          variant={row.is_active ? 'success' : 'neutral'}
        />
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'end',
      renderCell: (row) => (
        <HStack gap={1} hAlign="end">
          <IconButton
            label={`Edit ${row.name}`}
            icon={<Pencil size={15} />}
            variant="ghost"
            size="sm"
            onClick={() => openEditPlan(row)}
          />
          <IconButton
            label={
              row.is_active ? `Deactivate ${row.name}` : `Activate ${row.name}`
            }
            icon={<Power size={15} />}
            variant="ghost"
            size="sm"
            isDisabled={isTogglingPlanId === row.id}
            onClick={() => {
              if (row.is_active) {
                setPlanToDeactivate(row);
              } else {
                handleTogglePlan(row, true);
              }
            }}
          />
        </HStack>
      ),
    },
  ];

  return (
    <>
      <HStack width="100%" hAlign="between" vAlign="center" wrap="wrap" gap={3}>
        <TabList
          value={activeTab}
          onChange={(val) => setActiveTab(val as 'members' | 'plans')}
          hasDivider
        >
          <Tab value="members" label="Members" />
          <Tab value="plans" label="Plans" />
        </TabList>

        {activeTab === 'members' ? (
          <Button
            label="Add member"
            icon={<Plus size={16} />}
            variant="primary"
            size="sm"
            onClick={openAddMember}
          />
        ) : (
          <Button
            label="New plan"
            icon={<Plus size={16} />}
            variant="primary"
            size="sm"
            onClick={openCreatePlan}
          />
        )}
      </HStack>

      {activeTab === 'members' ? (
        <VStack gap={4} width="100%">
          <HStack width="100%" hAlign="between" vAlign="center" wrap="wrap" gap={3}>
            <Selector
              label="Status filter"
              isLabelHidden
              options={MEMBER_STATUS_FILTER_OPTIONS}
              value={statusFilter}
              onChange={(val) => setStatusFilter(val as MemberStatusFilter)}
              width={220}
            />

            <TextInput
              label="Search members"
              isLabelHidden
              type="search"
              placeholder="Search name or phone…"
              value={searchQuery}
              onChange={setSearchQuery}
              startIcon={<Search size={16} />}
              hasClear
              width={280}
            />
          </HStack>

          <Card padding={0} width="100%" className="fc-stat-card">
            <VStack
              isScrollable
              width="100%"
              onClick={(e) => {
                const target = e.target as HTMLElement;
                if (target.closest('button, a')) return;
                const tr = target.closest(
                  'tbody tr',
                ) as HTMLTableRowElement | null;
                if (!tr) return;
                const row = filteredMemberships[tr.sectionRowIndex];
                if (row) openMemberDetail(row);
              }}
            >
              <Table<MemberRow>
                data={filteredMemberships as MemberRow[]}
                columns={memberColumns}
                idKey="id"
                hasHover
                density="balanced"
                emptyState={
                  <EmptyState
                    title="No members found"
                    description={
                      memberships.length === 0
                        ? 'Click Add member above to sell a membership plan.'
                        : 'Try clearing your search or changing the status filter.'
                    }
                    isCompact
                  />
                }
              />
            </VStack>
          </Card>
        </VStack>
      ) : (
        <Card padding={0} width="100%" className="fc-stat-card">
          <VStack isScrollable width="100%">
            <Table<PlanRow>
              data={plans as PlanRow[]}
              columns={planColumns}
              idKey="id"
              hasHover
              density="balanced"
              emptyState={
                <EmptyState
                  title="No membership plans yet"
                  description="Click New plan above to create your first plan with price, included hours, and validity."
                  isCompact
                />
              }
            />
          </VStack>
        </Card>
      )}

      {/* Add Member Dialog */}
      <Dialog
        isOpen={isAddMemberOpen}
        onOpenChange={(open) => {
          if (!open && !isSavingMember) setIsAddMemberOpen(false);
        }}
        purpose="form"
        padding={6}
        width={640}
        maxHeight="90dvh"
      >
        <VStack gap={3} width="100%" className="fc-dialog-shell">
          <DialogHeader
            title="Add member"
            subtitle="Record a new membership sale and starting hour balance."
            onOpenChange={(open) => {
              if (!open && !isSavingMember) setIsAddMemberOpen(false);
            }}
          />

          <VStack gap={3} width="100%" className="fc-dialog-body">
            {activePlanOptions.length === 0 ? (
              <Banner
                status="warning"
                container="card"
                title="No active plans available. Create or activate a plan first."
              />
            ) : (
              <>
                <TextInput
                  label="Player or team name"
                  placeholder="e.g. Butwal United FC"
                  value={memberName}
                  onChange={(val) => {
                    setMemberName(val);
                    if (addMemberError) setAddMemberError(null);
                  }}
                  isRequired
                  width="100%"
                />

                <Grid columns={2} gap={3} width="100%">
                  <TextInput
                    label="Contact person"
                    placeholder="Optional"
                    value={contactPerson}
                    onChange={setContactPerson}
                    width="100%"
                  />
                  <TextInput
                    label="Phone"
                    placeholder="98XXXXXXXX"
                    value={memberPhone}
                    onChange={(val) => {
                      setMemberPhone(val);
                      if (addMemberError) setAddMemberError(null);
                    }}
                    isRequired
                    width="100%"
                  />
                </Grid>

                <Selector
                  label="Membership plan"
                  options={activePlanOptions}
                  value={selectedPlanId}
                  onChange={(val) => {
                    setSelectedPlanId(val);
                    if (addMemberError) setAddMemberError(null);
                  }}
                  width="100%"
                />

                <Grid columns={3} gap={3} width="100%">
                  <DateInput
                    label="Start date"
                    value={startDate as ISODateString}
                    onChange={(next) => {
                      if (next) {
                        setStartDate(next);
                        if (addMemberError) setAddMemberError(null);
                      }
                    }}
                    width="100%"
                  />
                  <Selector
                    label="Payment method"
                    options={MEMBERSHIP_PAYMENT_METHOD_OPTIONS}
                    value={memberPaymentMethod}
                    onChange={(val) =>
                      setMemberPaymentMethod(val as MembershipPaymentMethod)
                    }
                    width="100%"
                  />
                  <Selector
                    label="Payment status"
                    options={PAYMENT_STATUS_OPTIONS}
                    value={memberPaymentStatus}
                    onChange={(val) =>
                      setMemberPaymentStatus(val as MembershipPaymentStatus)
                    }
                    width="100%"
                  />
                </Grid>

                {memberPaymentStatus === 'paid' &&
                  memberPaymentMethod !== 'cash' && (
                    <TextInput
                      label="Payment reference"
                      description="5–10 characters (letters or numbers)"
                      placeholder="e.g. FP123456"
                      value={memberPaymentRef}
                      onChange={(val) => {
                        setMemberPaymentRef(val);
                        if (addMemberError) setAddMemberError(null);
                      }}
                      isRequired
                      width="100%"
                    />
                  )}
              </>
            )}

            {addMemberError && (
              <Banner status="error" container="card" title={addMemberError} />
            )}
          </VStack>

          <HStack gap={2} hAlign="end" width="100%" className="fc-dialog-footer">
            <Button
              label="Cancel"
              variant="secondary"
              isDisabled={isSavingMember}
              onClick={() => setIsAddMemberOpen(false)}
            />
            {activePlanOptions.length > 0 && (
              <Button
                label="Add member"
                variant="primary"
                isLoading={isSavingMember}
                onClick={handleCreateMember}
              />
            )}
          </HStack>
        </VStack>
      </Dialog>

      {/* Member Detail Dialog */}
      <Dialog
        isOpen={selectedMember !== null}
        onOpenChange={(open) => {
          if (!open && !isRenewing) setSelectedMember(null);
        }}
        purpose="form"
        padding={6}
        width={620}
      >
        {selectedMember && (
          <VStack gap={4} width="100%">
            <DialogHeader
              title={selectedMember.member_name}
              subtitle={
                selectedMember.contact_person
                  ? `${selectedMember.contact_person} · ${selectedMember.phone}`
                  : selectedMember.phone
              }
              onOpenChange={(open) => {
                if (!open && !isRenewing) setSelectedMember(null);
              }}
            />

            <HStack
              width="100%"
              hAlign="between"
              vAlign="center"
              wrap="wrap"
              gap={3}
            >
              <HStack gap={2} wrap="wrap" vAlign="center">
                {!selectedMember.is_active ? (
                  <Badge label="Inactive" variant="neutral" />
                ) : (
                  (() => {
                    const badge = getLifecycleBadge(
                      getMembershipLifecycleStatus(
                        selectedMember.expiry_date,
                        todayIso,
                      ),
                    );
                    return <Badge label={badge.label} variant={badge.variant} />;
                  })()
                )}
                <Badge
                  label={
                    selectedMember.payment_status === 'paid' ? 'Paid' : 'Unpaid'
                  }
                  variant={
                    selectedMember.payment_status === 'paid'
                      ? 'success'
                      : 'warning'
                  }
                />
                <Text type="body" size="sm" weight="semibold">
                  {getUsableMembershipHours(selectedMember)} paid hrs left
                  {selectedMember.unpaid_hours > 0
                    ? ` (+${selectedMember.unpaid_hours}h unpaid)`
                    : ''}
                </Text>
              </HStack>

              <HStack gap={2} wrap="wrap">
                {selectedMember.is_active &&
                  selectedMember.payment_status === 'unpaid' && (
                    <>
                      <Button
                        label="Mark as paid"
                        variant="primary"
                        size="sm"
                        onClick={openMarkPaidModal}
                      />
                      <Button
                        label="Cancel unpaid"
                        variant="secondary"
                        size="sm"
                        onClick={() => setIsCancelUnpaidOpen(true)}
                      />
                    </>
                  )}
                <Button
                  label="Renew"
                  icon={<RefreshCw size={15} />}
                  variant={
                    selectedMember.payment_status === 'unpaid'
                      ? 'secondary'
                      : 'primary'
                  }
                  size="sm"
                  isDisabled={
                    activePlans.length === 0 ||
                    !selectedMember.is_active ||
                    selectedMember.payment_status === 'unpaid'
                  }
                  onClick={openRenewModal}
                />
              </HStack>
            </HStack>

            <HStack gap={5} wrap="wrap" width="100%">
              <VStack gap={0.5}>
                <Text type="supporting" color="secondary">
                  Current plan
                </Text>
                <Text type="body" size="sm" weight="semibold">
                  {selectedMember.plan_name} (Rs.{' '}
                  {selectedMember.plan_price_npr.toLocaleString()})
                </Text>
              </VStack>
              <VStack gap={0.5}>
                <Text type="supporting" color="secondary">
                  Start date
                </Text>
                <Text type="body" size="sm">
                  {selectedMember.start_date}
                </Text>
              </VStack>
              <VStack gap={0.5}>
                <Text type="supporting" color="secondary">
                  Expiry date
                </Text>
                <Text type="body" size="sm">
                  {selectedMember.expiry_date}
                </Text>
              </VStack>
            </HStack>

            <Divider />

            {detailError && (
              <Banner status="error" container="card" title={detailError} />
            )}

            <VStack gap={2} width="100%">
              <Text type="body" size="sm" weight="semibold">
                Usage history
              </Text>
              {isLoadingDetail ? (
                <Text type="supporting" color="secondary">
                  Loading usage history…
                </Text>
              ) : detailLedger.length === 0 ? (
                <Text type="supporting" color="secondary">
                  No hour activity recorded yet.
                </Text>
              ) : (
                <VStack gap={2} width="100%">
                  {detailLedger.map((entry) => {
                    const badge = getLedgerBadge(entry.event_type);
                    const sign = entry.delta_hours > 0 ? '+' : '';
                    return (
                      <HStack
                        key={entry.id}
                        width="100%"
                        hAlign="between"
                        vAlign="center"
                        gap={2}
                      >
                        <HStack gap={2} vAlign="center" wrap="wrap">
                          <Badge label={badge.label} variant={badge.variant} />
                          <Text type="body" size="sm" weight="semibold">
                            {sign}
                            {entry.delta_hours} hrs
                          </Text>
                          <Text type="supporting" color="secondary">
                            (Balance: {entry.balance_after} hrs)
                          </Text>
                          {entry.note && (
                            <Text type="supporting" color="secondary">
                              · {entry.note}
                            </Text>
                          )}
                        </HStack>
                        <Text type="supporting" color="secondary">
                          {formatDateTime(entry.created_at)}
                        </Text>
                      </HStack>
                    );
                  })}
                </VStack>
              )}
            </VStack>

            <Divider />

            <VStack gap={2} width="100%">
              <Text type="body" size="sm" weight="semibold">
                Payment history
              </Text>
              {isLoadingDetail ? (
                <Text type="supporting" color="secondary">
                  Loading payment history…
                </Text>
              ) : detailPayments.length === 0 ? (
                <Text type="supporting" color="secondary">
                  No payments recorded yet.
                </Text>
              ) : (
                <VStack gap={2} width="100%">
                  {detailPayments.map((pay) => (
                    <HStack
                      key={pay.id}
                      width="100%"
                      hAlign="between"
                      vAlign="center"
                      gap={2}
                    >
                      <HStack gap={2} vAlign="center" wrap="wrap">
                        <Badge
                          label={pay.kind === 'renewal' ? 'Renewal' : 'Initial'}
                          variant="neutral"
                        />
                        <Text type="body" size="sm" weight="semibold">
                          Rs. {pay.amount_npr.toLocaleString()}
                        </Text>
                        <Text type="supporting" color="secondary">
                          via {formatPaymentMethod(pay.payment_method)}
                          {pay.payment_reference
                            ? ` (${pay.payment_reference})`
                            : ''}
                          {' · '}
                          {pay.plan_name}
                        </Text>
                      </HStack>
                      <Text type="supporting" color="secondary">
                        {formatDateTime(pay.created_at)}
                      </Text>
                    </HStack>
                  ))}
                </VStack>
              )}
            </VStack>

            <HStack gap={2} hAlign="end" width="100%">
              <Button
                label="Close"
                variant="secondary"
                onClick={() => setSelectedMember(null)}
              />
            </HStack>
          </VStack>
        )}
      </Dialog>

      {/* Mark as Paid Dialog */}
      <Dialog
        isOpen={isMarkPaidOpen}
        onOpenChange={(open) => {
          if (!open && !isMarkingPaid) setIsMarkPaidOpen(false);
        }}
        purpose="form"
        padding={6}
        width={500}
        maxHeight="65dvh"
      >
        {selectedMember && (
          <VStack gap={3} width="100%" className="fc-dialog-shell">
            <DialogHeader
              title="Mark as paid"
              subtitle={`${selectedMember.member_name} · ${selectedMember.unpaid_plan_name ?? selectedMember.plan_name} (Rs. ${(selectedMember.unpaid_amount_npr || selectedMember.plan_price_npr).toLocaleString()})`}
              onOpenChange={(open) => {
                if (!open && !isMarkingPaid) setIsMarkPaidOpen(false);
              }}
            />

            <VStack gap={3} width="100%" className="fc-dialog-body">
              <Text type="supporting" color="secondary">
                {selectedMember.unpaid_kind === 'renewal'
                  ? selectedMember.expiry_date < todayIso
                    ? `Old membership expired on ${selectedMember.expiry_date}. Marking as paid removes any expired leftover paid hours and sets validity from today.`
                    : `Marking as paid extends validity from ${selectedMember.expiry_date} and unlocks ${selectedMember.unpaid_hours} hrs.`
                  : `Marking as paid activates ${selectedMember.unpaid_hours} hrs and calculates validity from ${todayIso > selectedMember.start_date ? todayIso : selectedMember.start_date}.`}
              </Text>

              <Selector
                label="Payment method"
                options={MEMBERSHIP_PAYMENT_METHOD_OPTIONS}
                value={markPaidMethod}
                onChange={(val) => {
                  setMarkPaidMethod(val as MembershipPaymentMethod);
                  if (markPaidError) setMarkPaidError(null);
                }}
                width="100%"
              />

              {markPaidMethod !== 'cash' && (
                <TextInput
                  label="Payment reference"
                  description="5–10 characters (letters or numbers)"
                  placeholder="e.g. FP123456"
                  value={markPaidRef}
                  onChange={(val) => {
                    setMarkPaidRef(val);
                    if (markPaidError) setMarkPaidError(null);
                  }}
                  isRequired
                  width="100%"
                />
              )}

              {markPaidError && (
                <Banner status="error" container="card" title={markPaidError} />
              )}
            </VStack>

            <HStack gap={2} hAlign="end" width="100%" className="fc-dialog-footer">
              <Button
                label="Cancel"
                variant="secondary"
                isDisabled={isMarkingPaid}
                onClick={() => setIsMarkPaidOpen(false)}
              />
              <Button
                label="Confirm payment"
                variant="primary"
                isLoading={isMarkingPaid}
                onClick={handleMarkPaid}
              />
            </HStack>
          </VStack>
        )}
      </Dialog>

      {/* Cancel Unpaid Confirmation Dialog */}
      <Dialog
        isOpen={isCancelUnpaidOpen}
        onOpenChange={(open) => {
          if (!open && !isCancellingUnpaid) setIsCancelUnpaidOpen(false);
        }}
        purpose="form"
        padding={6}
        width={440}
        maxHeight="65dvh"
      >
        {selectedMember && (
          <VStack gap={4} width="100%">
            <DialogHeader
              title="Cancel unpaid balance"
              subtitle={selectedMember.member_name}
              onOpenChange={(open) => {
                if (!open && !isCancellingUnpaid) setIsCancelUnpaidOpen(false);
              }}
            />
            <Text type="supporting" color="secondary">
              {selectedMember.unpaid_kind === 'renewal'
                ? `This will remove only the ${selectedMember.unpaid_hours} unpaid renewal hours and keep the member's existing paid balance and expiry date.`
                : 'This will deactivate the unpaid sign-up and zero out its unused hours while keeping all history records.'}
            </Text>
            <HStack gap={2} hAlign="end" width="100%">
              <Button
                label="Keep"
                variant="secondary"
                isDisabled={isCancellingUnpaid}
                onClick={() => setIsCancelUnpaidOpen(false)}
              />
              <Button
                label="Cancel unpaid"
                variant="destructive"
                isLoading={isCancellingUnpaid}
                onClick={handleCancelUnpaid}
              />
            </HStack>
          </VStack>
        )}
      </Dialog>

      {/* Renew Membership Dialog */}
      <Dialog
        isOpen={isRenewOpen}
        onOpenChange={(open) => {
          if (!open && !isRenewing) setIsRenewOpen(false);
        }}
        purpose="form"
        padding={6}
        width={500}
        maxHeight="65dvh"
      >
        {selectedMember && (
          <VStack gap={3} width="100%" className="fc-dialog-shell">
            <DialogHeader
              title="Renew membership"
              subtitle={selectedMember.member_name}
              onOpenChange={(open) => {
                if (!open && !isRenewing) setIsRenewOpen(false);
              }}
            />

            <VStack gap={3} width="100%" className="fc-dialog-body">
              <Text type="supporting" color="secondary">
                {selectedMember.expiry_date < todayIso
                  ? 'This membership has expired. Renewing starts a fresh validity period from today.'
                  : `This membership is active until ${selectedMember.expiry_date}. Renewing extends the expiry date and adds the plan hours to the current ${selectedMember.hours_remaining} hrs remaining.`}
              </Text>

              <Selector
                label="Plan"
                options={activePlanOptions}
                value={renewPlanId}
                onChange={(val) => {
                  setRenewPlanId(val);
                  if (renewError) setRenewError(null);
                }}
                width="100%"
              />

              <Grid columns={2} gap={3} width="100%">
                <Selector
                  label="Payment method"
                  options={MEMBERSHIP_PAYMENT_METHOD_OPTIONS}
                  value={renewPaymentMethod}
                  onChange={(val) =>
                    setRenewPaymentMethod(val as MembershipPaymentMethod)
                  }
                  width="100%"
                />
                <Selector
                  label="Payment status"
                  options={PAYMENT_STATUS_OPTIONS}
                  value={renewPaymentStatus}
                  onChange={(val) =>
                    setRenewPaymentStatus(val as MembershipPaymentStatus)
                  }
                  width="100%"
                />
              </Grid>

              {renewPaymentStatus === 'paid' &&
                renewPaymentMethod !== 'cash' && (
                  <TextInput
                    label="Payment reference"
                    description="5–10 characters (letters or numbers)"
                    placeholder="e.g. FP123456"
                    value={renewPaymentRef}
                    onChange={(val) => {
                      setRenewPaymentRef(val);
                      if (renewError) setRenewError(null);
                    }}
                    isRequired
                    width="100%"
                  />
                )}

              {renewError && (
                <Banner status="error" container="card" title={renewError} />
              )}
            </VStack>

            <HStack gap={2} hAlign="end" width="100%" className="fc-dialog-footer">
              <Button
                label="Cancel"
                variant="secondary"
                isDisabled={isRenewing}
                onClick={() => setIsRenewOpen(false)}
              />
              <Button
                label="Confirm renewal"
                variant="primary"
                isLoading={isRenewing}
                onClick={handleRenew}
              />
            </HStack>
          </VStack>
        )}
      </Dialog>

      {/* Plan Create / Edit Dialog */}
      <Dialog
        isOpen={isPlanModalOpen}
        onOpenChange={(open) => {
          if (!open && !isSavingPlan) setIsPlanModalOpen(false);
        }}
        purpose="form"
        padding={6}
        width={640}
        maxHeight="90dvh"
      >
        <VStack gap={3} width="100%" className="fc-dialog-shell">
          <DialogHeader
            title={editingPlan ? 'Edit plan' : 'New membership plan'}
            subtitle={
              editingPlan
                ? 'Changes only apply to new memberships. Existing members keep their sold plan.'
                : 'Define the hours, price, and validity period for this plan.'
            }
            onOpenChange={(open) => {
              if (!open && !isSavingPlan) setIsPlanModalOpen(false);
            }}
          />

          <VStack gap={3} width="100%" className="fc-dialog-body">
            <TextInput
              label="Plan name"
              placeholder="e.g. Monthly 10 Hours"
              value={planName}
              onChange={(val) => {
                setPlanName(val);
                if (planError) setPlanError(null);
              }}
              isRequired
              width="100%"
            />

            <Grid columns={3} gap={3} width="100%">
              <NumberInput
                label="Price (Rs.)"
                value={planPrice}
                min={0}
                step={100}
                onChange={(val) => {
                  setPlanPrice(val ?? 0);
                  if (planError) setPlanError(null);
                }}
                isRequired
                width="100%"
              />
              <NumberInput
                label="Included hours"
                value={planHours}
                min={1}
                step={1}
                onChange={(val) => {
                  setPlanHours(val ?? 1);
                  if (planError) setPlanError(null);
                }}
                isRequired
                width="100%"
              />
              <NumberInput
                label="Validity (days)"
                value={planValidityDays}
                min={1}
                step={1}
                onChange={(val) => {
                  setPlanValidityDays(val ?? 1);
                  if (planError) setPlanError(null);
                }}
                isRequired
                width="100%"
              />
            </Grid>

            <Switch
              label="Plan is active (available for new members)"
              value={planIsActive}
              onChange={setPlanIsActive}
            />

            {planError && (
              <Banner status="error" container="card" title={planError} />
            )}
          </VStack>

          <HStack gap={2} hAlign="end" width="100%" className="fc-dialog-footer">
            <Button
              label="Cancel"
              variant="secondary"
              isDisabled={isSavingPlan}
              onClick={() => setIsPlanModalOpen(false)}
            />
            <Button
              label={editingPlan ? 'Save changes' : 'Create plan'}
              variant="primary"
              isLoading={isSavingPlan}
              onClick={handleSavePlan}
            />
          </HStack>
        </VStack>
      </Dialog>

      {/* Deactivate Plan Confirmation */}
      <Dialog
        isOpen={planToDeactivate !== null}
        onOpenChange={(open) => {
          if (!open && isTogglingPlanId === null) setPlanToDeactivate(null);
        }}
        purpose="form"
        padding={6}
        width={420}
      >
        {planToDeactivate && (
          <VStack gap={4} width="100%">
            <DialogHeader
              title="Deactivate plan"
              subtitle={`Deactivate "${planToDeactivate.name}"?`}
              onOpenChange={(open) => {
                if (!open && isTogglingPlanId === null) {
                  setPlanToDeactivate(null);
                }
              }}
            />
            <Text type="supporting" color="secondary">
              Staff will no longer be able to assign this plan to new members.
              Existing memberships already sold under this plan will not be
              affected.
            </Text>
            <HStack gap={2} hAlign="end" width="100%">
              <Button
                label="Cancel"
                variant="secondary"
                isDisabled={isTogglingPlanId !== null}
                onClick={() => setPlanToDeactivate(null)}
              />
              <Button
                label="Deactivate"
                variant="destructive"
                isLoading={isTogglingPlanId === planToDeactivate.id}
                onClick={() => handleTogglePlan(planToDeactivate, false)}
              />
            </HStack>
          </VStack>
        )}
      </Dialog>
    </>
  );
}
