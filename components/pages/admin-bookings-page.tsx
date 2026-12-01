'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  List,
  MessageCircle,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import type { DateRange } from '@astryxdesign/core/DateRangeInput';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Link } from '@astryxdesign/core/Link';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import {
  Table,
  pixel,
  useTableRowsVirtualization,
  useTableSortable,
  useTableSortableState,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import {
  createBlockedSlot,
  createBooking,
  deleteBlockedSlot,
  deleteBooking,
  getBookingsByDate,
  lookupActiveMembershipByPhone,
  searchCustomersForBooking,
  sendPregameReminder,
  updateBookingPayment,
  updateBookingStatus,
  type BlockedSlotRecord,
  type BookingRecord,
  type BookingStatus,
  type CustomerQuickMatch,
  type MembershipRecord,
  type PaymentMethod,
  type PaymentStatus,
  type PricingConfig,
} from '../../src/lib/admin-server';
import {
  END_HOUR,
  START_HOUR,
  buildWhatsAppReminderUrl,
  calculateBookingPrice,
  formatHour,
  formatHourRange,
  formatPaymentMethod,
  isMembershipCoveredBooking,
  validatePaymentReference,
} from '../../src/lib/booking-helpers';
import {
  clearCustomerSearchCache,
  getCachedCustomerSearch,
  setCachedCustomerSearch,
} from '../../src/lib/customer-search-cache';
import { useAdminHeaderActions } from './admin-shell';
import { BookingModals } from './bookings/booking-modals';
import { BookingSummaryCards } from './bookings/booking-summary-cards';
import { BookingTimetable } from './bookings/booking-timetable';

const HOURS = Array.from(
  { length: END_HOUR - START_HOUR },
  (_, index) => START_HOUR + index,
);

type BookingRow = Record<string, unknown> &
  BookingRecord & {
    time_slot: string;
    duration_label: string;
    amount_due: number;
  };

type StatusFilter = 'all' | 'confirmed' | 'pending';
type ViewMode = 'list' | 'timetable';

function formatDisplayDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
  return date.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function shiftDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, (m ?? 1) - 1, (d ?? 1) + deltaDays));
  return date.toISOString().slice(0, 10);
}

function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function expandIsoDateRange(start: string, end: string): string[] {
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) return [];
  const cur = new Date(sy, sm - 1, sd);
  const last = new Date(ey, em - 1, ed);
  const out: string[] = [];
  while (cur <= last && out.length < 60) {
    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, '0');
    const d = String(cur.getDate()).padStart(2, '0');
    out.push(`${y}-${m}-${d}`);
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

function getPaymentBadge(status: PaymentStatus) {
  if (status === 'paid') {
    return { variant: 'success' as const, label: 'Paid' };
  }
  if (status === 'advance_paid') {
    return { variant: 'warning' as const, label: 'Advance paid' };
  }
  return { variant: 'error' as const, label: 'Unpaid' };
}

export interface AdminBookingsPageProps {
  userEmail: string;
  initialDate: string;
  initialPricing: PricingConfig;
  initialCourts: string[];
  initialBookings: BookingRecord[];
  initialBlockedSlots: BlockedSlotRecord[];
}

export function AdminBookingsPage({
  userEmail: _userEmail,
  initialDate,
  initialPricing,
  initialCourts,
  initialBookings,
  initialBlockedSlots,
}: AdminBookingsPageProps) {
  const showToast = useToast();

  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [pricing, setPricing] = useState<PricingConfig>(initialPricing);
  const [courts, setCourts] = useState<string[]>(initialCourts);
  const [bookings, setBookings] = useState<BookingRecord[]>(initialBookings);
  const [blockedSlots, setBlockedSlots] =
    useState<BlockedSlotRecord[]>(initialBlockedSlots);
  const [isLoadingDate, setIsLoadingDate] = useState(false);

  const [viewMode, setViewMode] = useState<ViewMode>('timetable');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [courtFilter, setCourtFilter] = useState('all');

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [bookingDate, setBookingDate] = useState<string>(getTodayIsoDate);
  const [modalBookings, setModalBookings] =
    useState<BookingRecord[]>(initialBookings);
  const [modalBlocked, setModalBlocked] =
    useState<BlockedSlotRecord[]>(initialBlockedSlots);
  const [courtName, setCourtName] = useState<string>(
    initialCourts[0] ?? 'Court 1',
  );
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [startHour, setStartHour] = useState('17');
  const [endHour, setEndHour] = useState('18');
  const [repeatWeeks, setRepeatWeeks] = useState('1');
  const [customRepeatDates, setCustomRepeatDates] = useState<string[]>([]);
  const [dateRange, setDateRange] = useState<DateRange | null>(null);
  const [excludedRangeDates, setExcludedRangeDates] = useState<string[]>([]);
  const [status, setStatus] = useState<BookingStatus>('confirmed');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('unpaid');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paymentReference, setPaymentReference] = useState('');
  const [advanceAmount, setAdvanceAmount] = useState(500);
  const [customTotalAmount, setCustomTotalAmount] = useState<number | null>(
    null,
  );
  const [isSaving, setIsSaving] = useState(false);
  const [createSubmitted, setCreateSubmitted] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [matchedMembership, setMatchedMembership] =
    useState<MembershipRecord | null>(null);
  const [useMembershipHours, setUseMembershipHours] = useState(false);
  const [customerMatches, setCustomerMatches] = useState<CustomerQuickMatch[]>(
    [],
  );
  const [customerSearchField, setCustomerSearchField] = useState<
    'name' | 'phone' | null
  >(null);
  const [selectedCustomerMatch, setSelectedCustomerMatch] =
    useState<CustomerQuickMatch | null>(null);

  const [isBlockOpen, setIsBlockOpen] = useState(false);
  const [blockDate, setBlockDate] = useState<string>(initialDate);
  const [blockCourt, setBlockCourt] = useState<string>(
    initialCourts[0] ?? 'Court 1',
  );
  const [blockStartHour, setBlockStartHour] = useState('12');
  const [blockEndHour, setBlockEndHour] = useState('14');
  const [blockReason, setBlockReason] = useState('Maintenance');
  const [isBlocking, setIsBlocking] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);

  const [paymentTarget, setPaymentTarget] = useState<BookingRecord | null>(
    null,
  );
  const [editPayStatus, setEditPayStatus] = useState<PaymentStatus>('paid');
  const [editPayMethod, setEditPayMethod] = useState<PaymentMethod>('cash');
  const [editPayReference, setEditPayReference] = useState('');
  const [editAmountPaid, setEditAmountPaid] = useState(0);
  const [editPayRemark, setEditPayRemark] = useState('');
  const [isUpdatingPayment, setIsUpdatingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const [bookingToDelete, setBookingToDelete] = useState<BookingRecord | null>(
    null,
  );
  const [isDeleting, setIsDeleting] = useState(false);

  const [detailBooking, setDetailBooking] = useState<BookingRecord | null>(
    null,
  );

  const counts = useMemo(
    () => ({
      all: bookings.length,
      confirmed: bookings.filter((b) => b.status === 'confirmed').length,
      pending: bookings.filter((b) => b.status === 'pending').length,
    }),
    [bookings],
  );

  const cashSummary = useMemo(() => {
    let cash = 0;
    let fonepay = 0;
    let bank = 0;
    let other = 0;
    let due = 0;

    for (const b of bookings) {
      const paid = Math.max(0, b.amount_paid ?? 0);
      const total = Math.max(0, b.amount_total ?? 0);
      due += Math.max(0, total - paid);
      if (b.payment_method === 'fonepay') fonepay += paid;
      else if (b.payment_method === 'bank') bank += paid;
      else if (b.payment_method === 'cash') cash += paid;
      else other += paid;
    }

    return {
      cash,
      fonepay,
      bank,
      totalCollected: cash + fonepay + bank + other,
      due,
    };
  }, [bookings]);

  const tableRows = useMemo<BookingRow[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    return bookings
      .filter((b) => {
        if (statusFilter !== 'all' && b.status !== statusFilter) return false;
        if (courtFilter !== 'all' && b.court_name !== courtFilter) return false;
        if (
          q &&
          !b.customer_name.toLowerCase().includes(q) &&
          !(b.customer_phone || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .map((b) => {
        const hours = Math.max(1, b.end_hour - b.start_hour);
        return {
          ...b,
          time_slot: formatHourRange(b.start_hour, b.end_hour),
          duration_label: `${hours} ${hours === 1 ? 'hour' : 'hours'}`,
          amount_due: Math.max(0, (b.amount_total ?? 0) - (b.amount_paid ?? 0)),
        };
      });
  }, [bookings, statusFilter, courtFilter, searchQuery]);

  const { sortedData, sortConfig } = useTableSortableState<BookingRow>({
    data: tableRows,
    defaultSort: [{ sortKey: 'start_hour', direction: 'ascending' }],
  });

  const sortPlugin = useTableSortable<BookingRow>(sortConfig);
  const rowVirtualization = useTableRowsVirtualization({
    rowHeight: 68,
    initialViewportHeight: 520,
  });

  const getModalSlotStatus = useCallback(
    (court: string, hour: number) => {
      const blocked = modalBlocked.find(
        (b) =>
          b.court_name === court && hour >= b.start_hour && hour < b.end_hour,
      );
      if (blocked) return { taken: true, label: `Blocked: ${blocked.reason}` };

      const taken = modalBookings.some(
        (b) =>
          b.court_name === court && hour >= b.start_hour && hour < b.end_hour,
      );
      if (taken) return { taken: true, label: 'Booked' };

      return { taken: false, label: '' };
    },
    [modalBookings, modalBlocked],
  );

  const doesRangeConflict = useCallback(
    (court: string, start: number, length: number) => {
      const end = start + length;
      if (end > END_HOUR) return true;
      for (let h = start; h < end; h++) {
        if (getModalSlotStatus(court, h).taken) return true;
      }
      return false;
    },
    [getModalSlotStatus],
  );

  const startHourOptions = useMemo(
    () =>
      HOURS.map((h) => {
        const slot = getModalSlotStatus(courtName, h);
        const f = formatHour(h);
        return {
          value: String(h),
          label: slot.taken
            ? `${f.value}:00 ${f.period} (${slot.label})`
            : `${f.value}:00 ${f.period}`,
          disabled: slot.taken,
        };
      }),
    [courtName, getModalSlotStatus],
  );

  const endHourOptions = useMemo(() => {
    const start = Number(startHour);
    return Array.from(
      { length: Math.max(0, END_HOUR - start) },
      (_, idx) => start + 1 + idx,
    ).map((end) => {
      const len = end - start;
      const f = formatHour(end);
      const blocked = doesRangeConflict(courtName, start, len);
      const baseLabel = `${f.value}:00 ${f.period} (${len} ${len === 1 ? 'hour' : 'hours'})`;
      return {
        value: String(end),
        label: blocked ? `${baseLabel} (Unavailable)` : baseLabel,
        disabled: blocked,
      };
    });
  }, [courtName, startHour, doesRangeConflict]);

  const calculatedTotalAmount = useMemo(
    () =>
      calculateBookingPrice({
        courtName,
        startHour: Number(startHour),
        endHour: Number(endHour),
        pricing,
      }),
    [courtName, startHour, endHour, pricing],
  );

  const modalTotalAmount = customTotalAmount ?? calculatedTotalAmount;

  const loadDate = useCallback(
    async (nextDate: string) => {
      setSelectedDate(nextDate);
      setIsLoadingDate(true);
      try {
        const result = await getBookingsByDate({ data: nextDate });
        setPricing(result.pricing);
        setCourts(result.courts);
        setBookings(result.bookings);
        setBlockedSlots(result.blockedSlots);
      } catch {
        showToast({
          body: 'Could not load bookings for that date.',
          type: 'error',
          uniqueID: 'booking-load-error',
        });
      } finally {
        setIsLoadingDate(false);
      }
    },
    [showToast],
  );

  const openCreateModal = useCallback(
    async (
      targetDate: string,
      prefill?: { court?: string; hour?: number },
    ) => {
      setBookingDate(targetDate);
      if (prefill?.court) setCourtName(prefill.court);
      if (prefill?.hour !== undefined) {
        setStartHour(String(prefill.hour));
        setEndHour(String(Math.min(END_HOUR, prefill.hour + 1)));
      }
      setCustomTotalAmount(null);
      setRepeatWeeks('1');
      setCustomRepeatDates([targetDate]);
      setCreateSubmitted(false);
      setCreateError(null);
      setIsCreateOpen(true);
      if (targetDate === selectedDate) {
        setModalBookings(bookings);
        setModalBlocked(blockedSlots);
      } else {
        try {
          const res = await getBookingsByDate({ data: targetDate });
          setModalBookings(res.bookings);
          setModalBlocked(res.blockedSlots);
        } catch {
          setModalBookings([]);
          setModalBlocked([]);
        }
      }
    },
    [selectedDate, bookings, blockedSlots],
  );

  const handleModalDateChange = useCallback(
    async (nextDate: string) => {
      setBookingDate(nextDate);
      if (nextDate === selectedDate) {
        setModalBookings(bookings);
        setModalBlocked(blockedSlots);
        return;
      }
      try {
        const res = await getBookingsByDate({ data: nextDate });
        setModalBookings(res.bookings);
        setModalBlocked(res.blockedSlots);
      } catch {
        setModalBookings([]);
        setModalBlocked([]);
      }
    },
    [selectedDate, bookings, blockedSlots],
  );

  const handleRepeatWeeksChange = useCallback(
    (nextRepeat: string) => {
      setRepeatWeeks(nextRepeat);
      if (nextRepeat === 'custom') {
        setCustomRepeatDates((prev) => (prev.length > 0 ? prev : [bookingDate]));
      }
    },
    [bookingDate],
  );

  const handleToggleCustomRepeatDate = useCallback((dateStr: string) => {
    setCustomRepeatDates((prev) =>
      prev.includes(dateStr)
        ? prev.filter((d) => d !== dateStr)
        : [...prev, dateStr].sort(),
    );
  }, []);

  const handleStartHourChange = useCallback(
    (nextStart: string) => {
      setStartHour(nextStart);
      const nextStartNum = Number(nextStart);
      const currentEndNum = Number(endHour);
      if (
        currentEndNum <= nextStartNum ||
        doesRangeConflict(courtName, nextStartNum, currentEndNum - nextStartNum)
      ) {
        setEndHour(String(Math.min(END_HOUR, nextStartNum + 1)));
      }
    },
    [endHour, courtName, doesRangeConflict],
  );

  useEffect(() => {
    if (!isCreateOpen) {
      setCustomerMatches([]);
      setCustomerSearchField(null);
      setSelectedCustomerMatch(null);
      return;
    }
    if (!customerSearchField) {
      return;
    }
    const query =
      customerSearchField === 'name'
        ? customerName.trim()
        : customerPhone.trim();
    if (query.length < 2) {
      setCustomerMatches([]);
      return;
    }
    let cancelled = false;
    const applyMatches = (matches: CustomerQuickMatch[]) => {
      if (cancelled) return;
      const exactPhoneMatch =
        customerSearchField === 'phone'
          ? matches.find((m) => m.phone === query)
          : undefined;
      if (exactPhoneMatch && !customerName.trim()) {
        setCustomerName(exactPhoneMatch.name);
        setSelectedCustomerMatch(exactPhoneMatch);
      }
      const alreadyExact = matches.some(
        (m) =>
          m.name.toLowerCase() === customerName.trim().toLowerCase() &&
          m.phone === customerPhone.trim(),
      );
      setCustomerMatches(alreadyExact ? [] : matches);
    };

    const cached = getCachedCustomerSearch(query);
    if (cached) {
      applyMatches(cached);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const matches = await searchCustomersForBooking({
          data: { query },
        });
        setCachedCustomerSearch(query, matches);
        applyMatches(matches);
      } catch {
        if (!cancelled) setCustomerMatches([]);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isCreateOpen, customerSearchField, customerName, customerPhone]);

  const handleSelectCustomerMatch = useCallback((match: CustomerQuickMatch) => {
    setCustomerName(match.name);
    setCustomerPhone(match.phone);
    setSelectedCustomerMatch(match);
    setCustomerMatches([]);
    setCustomerSearchField(null);
  }, []);

  useEffect(() => {
    if (!isCreateOpen) {
      setMatchedMembership(null);
      setUseMembershipHours(false);
      return;
    }
    const trimmedPhone = customerPhone.trim();
    if (trimmedPhone.length < 7) {
      setMatchedMembership(null);
      setUseMembershipHours(false);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const found = await lookupActiveMembershipByPhone({
          data: { phone: trimmedPhone },
        });
        if (!cancelled) {
          setMatchedMembership(found);
          if (!found) setUseMembershipHours(false);
        }
      } catch {
        if (!cancelled) {
          setMatchedMembership(null);
          setUseMembershipHours(false);
        }
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isCreateOpen, customerPhone]);

  const totalMembershipHoursNeeded = useMemo(() => {
    const perBooking = Math.max(1, Number(endHour) - Number(startHour));
    if (repeatWeeks === 'custom') {
      return perBooking * Math.max(1, customRepeatDates.length);
    }
    if (repeatWeeks === 'range' && dateRange) {
      const count = expandIsoDateRange(dateRange.start, dateRange.end).filter(
        (d) => !excludedRangeDates.includes(d),
      ).length;
      return perBooking * Math.max(1, count);
    }
    return perBooking * Math.max(1, Number(repeatWeeks) || 1);
  }, [
    endHour,
    startHour,
    repeatWeeks,
    customRepeatDates.length,
    dateRange,
    excludedRangeDates,
  ]);

  const handleCreate = useCallback(async () => {
    setCreateSubmitted(true);
    setCreateError(null);
    const start = Number(startHour);
    const end = Number(endHour);
    const len = end - start;
    const isCustomRepeat = repeatWeeks === 'custom';
    const isRangeRepeat = repeatWeeks === 'range';
    const weeks = isCustomRepeat || isRangeRepeat ? 1 : Number(repeatWeeks);
    const rangeDates =
      isRangeRepeat && dateRange
        ? expandIsoDateRange(dateRange.start, dateRange.end).filter(
            (d) => !excludedRangeDates.includes(d),
          )
        : [];

    if (isCustomRepeat && customRepeatDates.length === 0) {
      const msg = 'Select at least one date on the calendar.';
      setCreateError(msg);
      showToast({
        body: msg,
        type: 'error',
        uniqueID: 'booking-repeat-validation',
      });
      return;
    }
    if (isRangeRepeat && rangeDates.length === 0) {
      const msg = 'Select a From – To date range.';
      setCreateError(msg);
      showToast({
        body: msg,
        type: 'error',
        uniqueID: 'booking-range-validation',
      });
      return;
    }
    if (!customerName.trim() || !customerPhone.trim()) {
      const msg = 'Enter both customer name and phone number.';
      setCreateError(msg);
      showToast({
        body: msg,
        type: 'error',
        uniqueID: 'booking-validation',
      });
      return;
    }
    if (end <= start || doesRangeConflict(courtName, start, len)) {
      const msg = 'Selected time slot is unavailable on this court.';
      setCreateError(msg);
      showToast({
        body: msg,
        type: 'error',
        uniqueID: 'booking-conflict',
      });
      return;
    }
    const usingMembership = Boolean(useMembershipHours && matchedMembership);
    if (!usingMembership) {
      const refErr = validatePaymentReference(paymentMethod, paymentReference);
      if (refErr) {
        setCreateError(refErr);
        showToast({
          body: refErr,
          type: 'error',
          uniqueID: 'booking-ref-validation',
        });
        return;
      }
    }

    setIsSaving(true);
    try {
      const targetDates = isCustomRepeat
        ? customRepeatDates
        : isRangeRepeat
          ? rangeDates
          : undefined;
      const created = await createBooking({
        data: {
          court_name: courtName,
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim(),
          booking_date: bookingDate,
          start_hour: start,
          end_hour: end,
          status,
          payment_status: paymentStatus,
          payment_method: paymentMethod,
          payment_reference:
            paymentMethod === 'cash' ? undefined : paymentReference.trim(),
          amount_total: modalTotalAmount,
          amount_paid:
            paymentStatus === 'paid'
              ? modalTotalAmount
              : paymentStatus === 'advance_paid'
                ? Math.min(modalTotalAmount, Math.max(0, advanceAmount))
                : 0,
          repeat_weeks: weeks,
          repeat_dates: targetDates,
          membership_id: usingMembership ? matchedMembership?.id : undefined,
          use_membership_hours: usingMembership,
        },
      });
      if (created.booking_date === selectedDate) {
        setBookings((prev) => [...prev, created]);
      } else {
        await loadDate(created.booking_date);
      }
      setCustomerName('');
      setCustomerPhone('');
      setPaymentReference('');
      setDateRange(null);
      setExcludedRangeDates([]);
      setMatchedMembership(null);
      setUseMembershipHours(false);
      setSelectedCustomerMatch(null);
      clearCustomerSearchCache();
      setIsCreateOpen(false);
      const count = isCustomRepeat
        ? customRepeatDates.length
        : isRangeRepeat
          ? rangeDates.length
          : weeks;
      showToast({
        body:
          count > 1
            ? `Created ${count} bookings for ${created.customer_name}`
            : `Booked ${created.court_name} for ${created.customer_name}`,
        uniqueID: 'booking-created',
      });
    } catch (err) {
      showToast({
        body:
          err instanceof Error ? err.message : 'Failed to create booking.',
        type: 'error',
        uniqueID: 'booking-create-error',
      });
    } finally {
      setIsSaving(false);
    }
  }, [
    startHour,
    endHour,
    repeatWeeks,
    customRepeatDates,
    dateRange,
    excludedRangeDates,
    customerName,
    customerPhone,
    doesRangeConflict,
    courtName,
    bookingDate,
    status,
    paymentStatus,
    paymentMethod,
    paymentReference,
    modalTotalAmount,
    advanceAmount,
    useMembershipHours,
    matchedMembership,
    selectedDate,
    loadDate,
    showToast,
  ]);

  const handleCreateBlock = useCallback(async () => {
    setBlockError(null);
    const start = Number(blockStartHour);
    const end = Number(blockEndHour);
    if (end <= start) {
      const msg = 'End time must be after start time.';
      setBlockError(msg);
      showToast({
        body: msg,
        type: 'error',
        uniqueID: 'block-validation',
      });
      return;
    }
    setIsBlocking(true);
    try {
      const created = await createBlockedSlot({
        data: {
          court_name: blockCourt,
          block_date: blockDate,
          start_hour: start,
          end_hour: end,
          reason: blockReason.trim() || 'Maintenance',
        },
      });
      if (blockDate === selectedDate) {
        setBlockedSlots((prev) => [...prev, created]);
      } else {
        await loadDate(blockDate);
      }
      setIsBlockOpen(false);
      showToast({
        body: `Blocked ${created.court_name} (${created.reason})`,
        uniqueID: `block-${created.id}`,
      });
    } catch {
      showToast({
        body: 'Could not block court slot.',
        type: 'error',
        uniqueID: 'block-error',
      });
    } finally {
      setIsBlocking(false);
    }
  }, [
    blockStartHour,
    blockEndHour,
    blockCourt,
    blockDate,
    blockReason,
    selectedDate,
    loadDate,
    showToast,
  ]);

  const handleUnblock = useCallback(
    async (block: BlockedSlotRecord) => {
      try {
        await deleteBlockedSlot({ data: { id: block.id } });
        setBlockedSlots((prev) => prev.filter((item) => item.id !== block.id));
        showToast({
          body: `Unblocked ${block.court_name}`,
          uniqueID: `unblock-${block.id}`,
        });
      } catch {
        showToast({
          body: 'Could not unblock slot.',
          type: 'error',
          uniqueID: 'unblock-error',
        });
      }
    },
    [showToast],
  );

  const handleToggleStatus = useCallback(
    async (booking: BookingRecord) => {
      const nextStatus: BookingStatus =
        booking.status === 'confirmed' ? 'pending' : 'confirmed';
      try {
        const updated = await updateBookingStatus({
          data: { id: booking.id, status: nextStatus },
        });
        setBookings((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        setDetailBooking((prev) => (prev?.id === updated.id ? updated : prev));
        clearCustomerSearchCache();
        showToast({
          body:
            updated.status === 'confirmed'
              ? `Confirmed ${updated.customer_name}’s booking & logged confirmation reminder`
              : `${updated.customer_name}’s booking marked pending`,
          uniqueID: `booking-status-${updated.id}`,
        });
      } catch {
        showToast({
          body: 'Could not update booking status.',
          type: 'error',
          uniqueID: 'booking-update-error',
        });
      }
    },
    [showToast],
  );

  const openPaymentModal = useCallback(
    (booking: BookingRecord) => {
      if (isMembershipCoveredBooking(booking)) {
        showToast({
          body: 'Covered by membership.',
          uniqueID: `booking-pay-membership-${booking.id}`,
        });
        return;
      }
      setPaymentTarget(booking);
      setEditPayStatus(booking.payment_status);
      setEditPayMethod(booking.payment_method);
      setEditPayReference(booking.payment_reference ?? '');
      setEditAmountPaid(
        booking.amount_paid > 0 ? booking.amount_paid : booking.amount_total,
      );
      setEditPayRemark(booking.payment_remark ?? '');
      setPaymentError(null);
    },
    [showToast],
  );

  const handleSavePayment = useCallback(async () => {
    if (!paymentTarget) return;
    const refErr = validatePaymentReference(editPayMethod, editPayReference);
    if (refErr) {
      setPaymentError(refErr);
      showToast({
        body: refErr,
        type: 'error',
        uniqueID: 'booking-pay-ref-required',
      });
      return;
    }
    const isRevertingOrChangingPaid =
      paymentTarget.payment_status === 'paid' &&
      (editPayStatus !== 'paid' ||
        editPayMethod !== paymentTarget.payment_method);
    if (isRevertingOrChangingPaid && !editPayRemark.trim()) {
      const msg =
        'Please enter a remark explaining why this paid booking is being changed.';
      setPaymentError(msg);
      showToast({
        body: msg,
        type: 'error',
        uniqueID: 'booking-pay-remark-required',
      });
      return;
    }
    setPaymentError(null);

    setIsUpdatingPayment(true);
    try {
      const updated = await updateBookingPayment({
        data: {
          id: paymentTarget.id,
          payment_status: editPayStatus,
          payment_method: editPayMethod,
          payment_reference:
            editPayMethod === 'cash' ? undefined : editPayReference.trim(),
          amount_paid: editAmountPaid,
          remark: editPayRemark.trim(),
        },
      });
      setBookings((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setDetailBooking((prev) => (prev?.id === updated.id ? updated : prev));
      clearCustomerSearchCache();
      setPaymentTarget(null);
      showToast({
        body: `Updated payment for ${updated.customer_name}`,
        uniqueID: `booking-pay-${updated.id}`,
      });
    } catch (err) {
      showToast({
        body: err instanceof Error ? err.message : 'Could not update payment.',
        type: 'error',
        uniqueID: 'booking-pay-error',
      });
    } finally {
      setIsUpdatingPayment(false);
    }
  }, [
    paymentTarget,
    editPayStatus,
    editPayMethod,
    editPayReference,
    editAmountPaid,
    editPayRemark,
    showToast,
  ]);

  const handleQuickCashPaid = useCallback(
    async (booking: BookingRecord) => {
      if (isMembershipCoveredBooking(booking)) {
        showToast({
          body: 'Covered by membership.',
          uniqueID: `booking-cash-membership-${booking.id}`,
        });
        return;
      }
      try {
        const updated = await updateBookingPayment({
          data: {
            id: booking.id,
            payment_status: 'paid',
            payment_method: 'cash',
            amount_paid: booking.amount_total,
          },
        });
        setBookings((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        setDetailBooking((prev) => (prev?.id === updated.id ? updated : prev));
        clearCustomerSearchCache();
        showToast({
          body: `${updated.customer_name} marked paid in cash (NPR ${updated.amount_total})`,
          uniqueID: `booking-cash-${updated.id}`,
        });
      } catch (err) {
        showToast({
          body:
            err instanceof Error ? err.message : 'Could not mark paid in cash.',
          type: 'error',
          uniqueID: 'booking-cash-error',
        });
      }
    },
    [showToast],
  );

  const handleSendPregameReminder = useCallback(
    async (booking: BookingRecord) => {
      try {
        const updated = await sendPregameReminder({ data: { id: booking.id } });
        setBookings((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        setDetailBooking((prev) => (prev?.id === updated.id ? updated : prev));
        const waUrl = buildWhatsAppReminderUrl(updated, 'pregame');
        window.open(waUrl, '_blank', 'noopener,noreferrer');
        showToast({
          body: `Pre-game reminder triggered for ${updated.customer_name}`,
          uniqueID: `booking-rem-${updated.id}`,
        });
      } catch {
        showToast({
          body: 'Could not send reminder.',
          type: 'error',
          uniqueID: 'booking-rem-error',
        });
      }
    },
    [showToast],
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!bookingToDelete) return;
    setIsDeleting(true);
    try {
      await deleteBooking({ data: { id: bookingToDelete.id } });
      setBookings((prev) =>
        prev.filter((item) => item.id !== bookingToDelete.id),
      );
      setDetailBooking((prev) =>
        prev?.id === bookingToDelete.id ? null : prev,
      );
      clearCustomerSearchCache();
      showToast({
        body: `Moved ${bookingToDelete.customer_name}’s booking to Trash`,
        uniqueID: `booking-delete-${bookingToDelete.id}`,
      });
      setBookingToDelete(null);
    } catch {
      showToast({
        body: 'Could not remove booking.',
        type: 'error',
        uniqueID: 'booking-delete-error',
      });
    } finally {
      setIsDeleting(false);
    }
  }, [bookingToDelete, showToast]);

  const columns: TableColumn<BookingRow>[] = useMemo(
    () => [
      {
        key: 'start_hour',
        header: 'Time',
        sortable: true,
        renderCell: (row) => (
          <VStack gap={0.5}>
            <Text type="body" weight="semibold">
              {row.time_slot}
            </Text>
            <Text type="supporting" color="secondary">
              {row.duration_label}
              {row.series_id ? ' · Weekly' : ''}
            </Text>
          </VStack>
        ),
      },
      {
        key: 'court_name',
        header: 'Court',
        sortable: true,
        renderCell: (row) => <Badge variant="neutral" label={row.court_name} />,
      },
      {
        key: 'customer_name',
        header: 'Customer',
        sortable: true,
        renderCell: (row) => (
          <HStack gap={3} vAlign="center">
            <Avatar name={row.customer_name} size="sm" tooltip={false} />
            <VStack gap={0.5}>
              <Text type="body" weight="semibold">
                {row.customer_name}
              </Text>
              <HStack gap={2} vAlign="center">
                <Link
                  href={`tel:${row.customer_phone}`}
                  type="supporting"
                  color="secondary"
                >
                  {row.customer_phone}
                </Link>
                <Link
                  href={buildWhatsAppReminderUrl(
                    row,
                    row.status === 'confirmed' ? 'pregame' : 'confirmed',
                  )}
                  label={`WhatsApp ${row.customer_name}`}
                  isExternalLink
                  type="supporting"
                  color="inherit"
                >
                  <HStack vAlign="center" className="fc-whatsapp-link">
                    <MessageCircle size={13} />
                  </HStack>
                </Link>
              </HStack>
            </VStack>
          </HStack>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        sortable: true,
        renderCell: (row) => (
          <Badge
            variant={row.status === 'confirmed' ? 'success' : 'warning'}
            label={row.status === 'confirmed' ? 'Confirmed' : 'Pending'}
          />
        ),
      },
      {
        key: 'payment_status',
        header: 'Payment',
        sortable: true,
        renderCell: (row) => {
          if (isMembershipCoveredBooking(row)) {
            return (
              <VStack gap={0.5}>
                <Badge variant="info" label="Covered by membership" />
                <Text type="supporting" color="secondary">
                  {row.membership_hours_used ?? 0} hr(s) used
                </Text>
              </VStack>
            );
          }

          const badge = getPaymentBadge(row.payment_status);
          const colorClass =
            row.payment_status === 'paid'
              ? 'fc-payment-paid'
              : row.payment_status === 'advance_paid'
                ? 'fc-payment-advance'
                : 'fc-payment-unpaid';
          const PaymentIcon =
            row.payment_status === 'paid'
              ? CheckCircle2
              : row.payment_status === 'advance_paid'
                ? Clock
                : AlertCircle;

          return (
            <VStack gap={0.5}>
              <HStack gap={1} vAlign="center" className={colorClass}>
                <PaymentIcon size={13} />
                <Text type="supporting" weight="medium" color="inherit">
                  {badge.label} · {formatPaymentMethod(row.payment_method)}
                </Text>
              </HStack>
              <Text type="supporting" color="secondary">
                {row.amount_due > 0
                  ? `Due: NPR ${row.amount_due}`
                  : `Paid: NPR ${row.amount_total}`}
              </Text>
            </VStack>
          );
        },
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'end',
        width: pixel(170),
        renderCell: (row) => (
          <HStack gap={1} hAlign="end" vAlign="center" wrap="nowrap">
            {row.status === 'pending' && (
              <Button
                label="Confirm"
                icon={<Check size={14} />}
                variant="primary"
                size="sm"
                onClick={() => handleToggleStatus(row)}
              />
            )}
            <DropdownMenu
              alignment="end"
              renderTrigger={(triggerProps) => (
                <IconButton
                  {...triggerProps}
                  label={`More actions for ${row.customer_name}`}
                  icon={<MoreVertical size={16} />}
                  variant="ghost"
                  size="sm"
                />
              )}
              items={[
                {
                  id: 'toggle',
                  label:
                    row.status === 'pending'
                      ? 'Confirm booking'
                      : 'Mark as pending',
                  icon:
                    row.status === 'pending' ? (
                      <Check size={16} />
                    ) : (
                      <Clock size={16} />
                    ),
                  onClick: () => handleToggleStatus(row),
                },
                ...(!isMembershipCoveredBooking(row) &&
                row.payment_status !== 'paid'
                  ? [
                      {
                        id: 'cash',
                        label: 'Paid in cash',
                        icon: <CreditCard size={16} />,
                        onClick: () => handleQuickCashPaid(row),
                      },
                    ]
                  : []),
                ...(!isMembershipCoveredBooking(row)
                  ? [
                      {
                        id: 'payment',
                        label:
                          row.payment_status === 'paid'
                            ? 'Revert / edit payment'
                            : 'Edit payment',
                        icon: <Pencil size={16} />,
                        onClick: () => openPaymentModal(row),
                      },
                    ]
                  : []),
                {
                  id: 'reminder',
                  label: 'Send pre-game reminder',
                  icon: <Bell size={16} />,
                  onClick: () => handleSendPregameReminder(row),
                },
                { type: 'divider' },
                {
                  id: 'cancel',
                  label: 'Cancel booking',
                  variant: 'destructive',
                  icon: <X size={16} />,
                  onClick: () => setBookingToDelete(row),
                },
              ]}
            />
          </HStack>
        ),
      },
    ],
    [
      handleToggleStatus,
      handleQuickCashPaid,
      openPaymentModal,
      handleSendPregameReminder,
    ],
  );

  const hasActiveFilters =
    statusFilter !== 'all' ||
    courtFilter !== 'all' ||
    searchQuery.trim() !== '';

  const visibleCourts = useMemo(
    () =>
      courtFilter === 'all'
        ? courts
        : courts.filter((c) => c === courtFilter),
    [courts, courtFilter],
  );

  const matchingBookingIds = useMemo(
    () => new Set(tableRows.map((row) => row.id)),
    [tableRows],
  );

  const resetFilters = useCallback(() => {
    setStatusFilter('all');
    setCourtFilter('all');
    setSearchQuery('');
  }, []);

  const hourOptionsAll = useMemo(
    () =>
      HOURS.map((h) => {
        const f = formatHour(h);
        return { value: String(h), label: `${f.value}:00 ${f.period}` };
      }),
    [],
  );

  const endHourOptionsAll = useMemo(
    () =>
      Array.from(
        { length: END_HOUR - START_HOUR },
        (_, i) => START_HOUR + 1 + i,
      ).map((h) => {
        const f = formatHour(h);
        return { value: String(h), label: `${f.value}:00 ${f.period}` };
      }),
    [],
  );

  const headerActions = useMemo(
    () => (
      <>
        <HStack gap={1} vAlign="center" className="fc-date-nav">
          <IconButton
            label="Previous day"
            icon={<ChevronLeft size={16} />}
            variant="ghost"
            size="sm"
            isDisabled={isLoadingDate}
            onClick={() => loadDate(shiftDate(selectedDate, -1))}
          />
          <Text type="body" size="sm" weight="semibold">
            {formatDisplayDate(selectedDate)}
          </Text>
          <IconButton
            label="Next day"
            icon={<ChevronRight size={16} />}
            variant="ghost"
            size="sm"
            isDisabled={isLoadingDate}
            onClick={() => loadDate(shiftDate(selectedDate, 1))}
          />
        </HStack>

        <Button
          label="Today"
          variant="secondary"
          size="sm"
          isDisabled={isLoadingDate || selectedDate === getTodayIsoDate()}
          onClick={() => loadDate(getTodayIsoDate())}
        />

        <Button
          label="Block slot"
          icon={<Ban size={15} />}
          variant="secondary"
          size="sm"
          onClick={() => {
            setBlockDate(selectedDate);
            setIsBlockOpen(true);
          }}
        />

        <Button
          label="New booking"
          icon={<Plus size={16} />}
          variant="primary"
          size="sm"
          onClick={() => openCreateModal(selectedDate)}
        />
      </>
    ),
    [isLoadingDate, loadDate, openCreateModal, selectedDate],
  );

  useAdminHeaderActions(headerActions);

  return (
    <>
      <BookingSummaryCards cashSummary={cashSummary} isLoading={isLoadingDate} />

      {blockedSlots.length > 0 && (
        <Card padding={3} className="fc-stat-card">
          <HStack gap={3} vAlign="center" wrap="wrap">
            <Text type="supporting" weight="semibold">
              Blocked slots:
            </Text>
            {blockedSlots.map((block) => (
              <HStack key={block.id} gap={1} vAlign="center">
                <Badge
                  variant="error"
                  label={`${block.court_name} ${formatHourRange(block.start_hour, block.end_hour)} · ${block.reason}`}
                />
                <Button
                  label="Unblock"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleUnblock(block)}
                />
              </HStack>
            ))}
          </HStack>
        </Card>
      )}

      <HStack
        width="100%"
        hAlign="between"
        vAlign="center"
        wrap="wrap"
        gap={3}
      >
        <HStack gap={3} vAlign="center" wrap="wrap">
          <SegmentedControl
            label="View mode"
            value={viewMode}
            onChange={(next) => {
              if (next === 'list' || next === 'timetable') {
                setViewMode(next);
              }
            }}
          >
            <SegmentedControlItem
              value="timetable"
              label="Timetable"
              icon={<CalendarDays size={14} />}
            />
            <SegmentedControlItem
              value="list"
              label="List"
              icon={<List size={14} />}
            />
          </SegmentedControl>

          <SegmentedControl
            label="Show bookings by status"
            value={statusFilter}
            onChange={(next) => {
              if (
                next === 'all' ||
                next === 'confirmed' ||
                next === 'pending'
              ) {
                setStatusFilter(next);
              }
            }}
          >
            <SegmentedControlItem value="all" label={`All (${counts.all})`} />
            <SegmentedControlItem
              value="confirmed"
              label={`Confirmed (${counts.confirmed})`}
            />
            <SegmentedControlItem
              value="pending"
              label={`Pending (${counts.pending})`}
            />
          </SegmentedControl>
        </HStack>

        <HStack gap={2} vAlign="center" wrap="wrap">
          <TextInput
            label="Search by customer name or phone"
            isLabelHidden
            type="search"
            placeholder="Search name or phone…"
            value={searchQuery}
            onChange={setSearchQuery}
            startIcon={<Search size={16} />}
            hasClear
            width={240}
          />

          <Selector
            label="Court"
            isLabelHidden
            value={courtFilter}
            onChange={(next) => {
              if (next) setCourtFilter(next);
            }}
            options={[
              { value: 'all', label: 'All courts' },
              ...courts.map((c) => ({ value: c, label: c })),
            ]}
            width={160}
          />
        </HStack>
      </HStack>

      {viewMode === 'list' ? (
        <Card padding={0} width="100%" className="fc-stat-card">
          <VStack
            isScrollable
            width="100%"
            height={sortedData.length > 40 ? 520 : undefined}
            onClick={(e) => {
              const target = e.target as HTMLElement;
              if (
                target.closest(
                  'button, a, [role="menuitem"], [role="menu"], input, select',
                )
              ) {
                return;
              }
              const tr = target.closest(
                'tbody tr',
              ) as HTMLTableRowElement | null;
              if (!tr) return;
              const row = sortedData[tr.sectionRowIndex];
              if (row) {
                setDetailBooking(row);
              }
            }}
          >
            <Table<BookingRow>
              data={sortedData}
              columns={columns}
              idKey="id"
              hasHover
              density="balanced"
              virtualization={
                sortedData.length > 40 ? rowVirtualization : undefined
              }
              plugins={{
                sort: sortPlugin,
              }}
              emptyState={
                <EmptyState
                  title="No bookings match your filters"
                  description={
                    hasActiveFilters
                      ? 'Try a different date or clear the search.'
                      : 'Create a new booking to reserve a court slot.'
                  }
                  isCompact
                  actions={
                    hasActiveFilters ? (
                      <Button
                        label="Clear filters"
                        variant="secondary"
                        onClick={resetFilters}
                      />
                    ) : (
                      <Button
                        label="New booking"
                        icon={<Plus size={16} />}
                        variant="primary"
                        onClick={() => openCreateModal(selectedDate)}
                      />
                    )
                  }
                />
              }
            />
          </VStack>
        </Card>
      ) : (
        <BookingTimetable
          hours={HOURS}
          courts={visibleCourts}
          bookings={bookings}
          matchingBookingIds={hasActiveFilters ? matchingBookingIds : undefined}
          blockedSlots={blockedSlots}
          isToday={(() => {
            const now = new Date();
            const y = now.getFullYear();
            const m = String(now.getMonth() + 1).padStart(2, '0');
            const d = String(now.getDate()).padStart(2, '0');
            return selectedDate === `${y}-${m}-${d}`;
          })()}
          onSelectBooking={setDetailBooking}
          onSelectAvailableSlot={(court, hour) =>
            openCreateModal(selectedDate, { court, hour })
          }
        />
      )}

      <Text type="supporting" color="secondary">
        Showing {sortedData.length}{' '}
        {sortedData.length === 1 ? 'booking' : 'bookings'} for{' '}
        {formatDisplayDate(selectedDate)}
      </Text>

      <BookingModals
        courts={courts}
        formatDisplayDate={formatDisplayDate}
        formatPaymentMethod={formatPaymentMethod}
        isCreateOpen={isCreateOpen}
        onCreateOpenChange={setIsCreateOpen}
        bookingDate={bookingDate}
        onBookingDateChange={handleModalDateChange}
        courtName={courtName}
        onCourtNameChange={setCourtName}
        repeatWeeks={repeatWeeks}
        onRepeatWeeksChange={handleRepeatWeeksChange}
        customRepeatDates={customRepeatDates}
        onToggleCustomRepeatDate={handleToggleCustomRepeatDate}
        dateRange={dateRange}
        onDateRangeChange={(next) => {
          setDateRange(next);
          setExcludedRangeDates([]);
        }}
        excludedRangeDates={excludedRangeDates}
        onToggleExcludeRangeDate={(d) => {
          setExcludedRangeDates((prev) =>
            prev.includes(d) ? prev.filter((item) => item !== d) : [...prev, d],
          );
        }}
        startHour={startHour}
        onStartHourChange={handleStartHourChange}
        endHour={endHour}
        onEndHourChange={setEndHour}
        startHourOptions={startHourOptions}
        endHourOptions={endHourOptions}
        customerName={customerName}
        onCustomerNameChange={(val) => {
          setCustomerName(val);
          setCustomerSearchField('name');
          if (
            selectedCustomerMatch &&
            val.trim().toLowerCase() !==
              selectedCustomerMatch.name.trim().toLowerCase()
          ) {
            setCustomerPhone('');
            setSelectedCustomerMatch(null);
            setMatchedMembership(null);
            setUseMembershipHours(false);
          }
        }}
        customerPhone={customerPhone}
        onCustomerPhoneChange={(val) => {
          setCustomerPhone(val);
          setCustomerSearchField('phone');
          if (
            selectedCustomerMatch &&
            val.trim() !== selectedCustomerMatch.phone
          ) {
            setSelectedCustomerMatch(null);
          }
        }}
        status={status}
        onStatusChange={setStatus}
        paymentStatus={paymentStatus}
        onPaymentStatusChange={setPaymentStatus}
        paymentMethod={paymentMethod}
        onPaymentMethodChange={(next) => {
          setPaymentMethod(next);
          if (next === 'cash') setPaymentReference('');
        }}
        paymentReference={paymentReference}
        onPaymentReferenceChange={setPaymentReference}
        advanceAmount={advanceAmount}
        onAdvanceAmountChange={setAdvanceAmount}
        calculatedTotalAmount={calculatedTotalAmount}
        modalTotalAmount={modalTotalAmount}
        isCustomTotal={customTotalAmount !== null}
        onTotalAmountChange={(val) =>
          setCustomTotalAmount(val === calculatedTotalAmount ? null : val)
        }
        isSaving={isSaving}
        createSubmitted={createSubmitted}
        createError={createError}
        onCreate={handleCreate}
        matchedMembership={matchedMembership}
        useMembershipHours={useMembershipHours}
        onUseMembershipHoursChange={setUseMembershipHours}
        totalMembershipHoursNeeded={totalMembershipHoursNeeded}
        customerMatches={customerMatches}
        customerSearchField={customerSearchField}
        onSelectCustomerMatch={handleSelectCustomerMatch}
        isBlockOpen={isBlockOpen}
        onBlockOpenChange={(open) => {
          setIsBlockOpen(open);
          if (open) setBlockError(null);
        }}
        blockDate={blockDate}
        onBlockDateChange={setBlockDate}
        blockCourt={blockCourt}
        onBlockCourtChange={setBlockCourt}
        blockStartHour={blockStartHour}
        onBlockStartHourChange={setBlockStartHour}
        blockEndHour={blockEndHour}
        onBlockEndHourChange={setBlockEndHour}
        blockReason={blockReason}
        onBlockReasonChange={setBlockReason}
        hourOptionsAll={hourOptionsAll}
        endHourOptionsAll={endHourOptionsAll}
        isBlocking={isBlocking}
        blockError={blockError}
        onCreateBlock={handleCreateBlock}
        paymentTarget={paymentTarget}
        onClosePayment={() => setPaymentTarget(null)}
        editPayStatus={editPayStatus}
        onEditPayStatusChange={setEditPayStatus}
        editPayMethod={editPayMethod}
        onEditPayMethodChange={(next) => {
          setEditPayMethod(next);
          if (next === 'cash') setEditPayReference('');
        }}
        editPayReference={editPayReference}
        onEditPayReferenceChange={setEditPayReference}
        editAmountPaid={editAmountPaid}
        onEditAmountPaidChange={setEditAmountPaid}
        editPayRemark={editPayRemark}
        onEditPayRemarkChange={(val) => {
          setEditPayRemark(val);
          if (paymentError) setPaymentError(null);
        }}
        isUpdatingPayment={isUpdatingPayment}
        paymentError={paymentError}
        onSavePayment={handleSavePayment}
        bookingToDelete={bookingToDelete}
        onCloseDelete={() => setBookingToDelete(null)}
        isDeleting={isDeleting}
        onConfirmDelete={handleConfirmDelete}
        detailBooking={detailBooking}
        onCloseDetail={() => setDetailBooking(null)}
        onToggleDetailStatus={handleToggleStatus}
        onEditDetailPayment={openPaymentModal}
        onSendDetailReminder={handleSendPregameReminder}
        onDeleteFromDetail={setBookingToDelete}
      />
    </>
  );
}
