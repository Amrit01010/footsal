'use client';

import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  MessageCircle,
  MoreVertical,
  Pencil,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Divider } from '@astryxdesign/core/Divider';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Link } from '@astryxdesign/core/Link';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import {
  Table,
  paginateData,
  useTablePagination,
  type TableColumn,
} from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import {
  deleteBooking,
  getCustomerHistory,
  saveCustomerProfile,
  updateBookingPayment,
  updateBookingStatus,
  type BookingRecord,
  type BookingStatus,
  type CustomerSummary,
  type PaymentMethod,
  type PaymentStatus,
} from '../../src/lib/admin-server';
import {
  PAYMENT_METHOD_OPTIONS,
  formatHourRange,
  isMembershipCoveredBooking,
  normalizePhoneForWhatsApp,
  validatePaymentReference,
} from '../../src/lib/booking-helpers';

type CustomerRow = Record<string, unknown> & CustomerSummary;

export interface AdminCustomersPageProps {
  userEmail: string;
  initialCustomers: CustomerSummary[];
}

export function AdminCustomersPage({
  userEmail: _userEmail,
  initialCustomers,
}: AdminCustomersPageProps) {
  const showToast = useToast();
  const [customers, setCustomers] =
    useState<CustomerSummary[]>(initialCustomers);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [selected, setSelected] = useState<CustomerSummary | null>(null);
  const [history, setHistory] = useState<BookingRecord[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [editNoShows, setEditNoShows] = useState(0);
  const [editNote, setEditNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const [editingBooking, setEditingBooking] = useState<BookingRecord | null>(
    null,
  );
  const [editBookingStatus, setEditBookingStatus] =
    useState<BookingStatus>('confirmed');
  const [editPaymentStatus, setEditPaymentStatus] =
    useState<PaymentStatus>('unpaid');
  const [editPaymentMethod, setEditPaymentMethod] =
    useState<PaymentMethod>('cash');
  const [editPaymentReference, setEditPaymentReference] = useState('');
  const [editAmountPaid, setEditAmountPaid] = useState(0);
  const [editBookingRemark, setEditBookingRemark] = useState('');
  const [editBookingError, setEditBookingError] = useState<string | null>(null);
  const [isUpdatingBooking, setIsUpdatingBooking] = useState(false);

  const [deletingBooking, setDeletingBooking] = useState<BookingRecord | null>(
    null,
  );
  const [deleteRemark, setDeleteRemark] = useState('');
  const [deleteSubmitted, setDeleteSubmitted] = useState(false);
  const [isDeletingBooking, setIsDeletingBooking] = useState(false);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.private_note.toLowerCase().includes(q),
    );
  }, [customers, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredCustomers.length / pageSize));
  const safePage = Math.min(page, totalPages);

  const paginatedCustomers = useMemo(
    () =>
      paginateData(filteredCustomers as CustomerRow[], safePage, pageSize),
    [filteredCustomers, safePage, pageSize],
  );

  const paginationPlugin = useTablePagination<CustomerRow>({
    page: safePage,
    onPageChange: setPage,
    totalItems: filteredCustomers.length,
    pageSize,
    pageSizeOptions: [10, 25, 50],
    onPageSizeChange: (nextSize) => {
      setPageSize(nextSize);
      setPage(1);
    },
  });

  const openCustomerModal = async (customer: CustomerSummary) => {
    setSelected(customer);
    setEditNoShows(customer.no_show_count);
    setEditNote(customer.private_note);
    setIsLoadingHistory(true);
    try {
      const rows = await getCustomerHistory({ data: customer.phone });
      setHistory(rows);
    } catch {
      setHistory([]);
    } finally {
      setIsLoadingHistory(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!selected) return;
    setIsSaving(true);
    try {
      const updated = await saveCustomerProfile({
        data: {
          phone: selected.phone,
          name: selected.name,
          no_show_count: editNoShows,
          private_note: editNote,
        },
      });
      setCustomers((prev) =>
        prev.map((c) =>
          c.phone === updated.phone
            ? {
                ...c,
                no_show_count: updated.no_show_count,
                private_note: updated.private_note,
              }
            : c,
        ),
      );
      setSelected(null);
      showToast({
        body: `Saved customer profile for ${selected.name}`,
        uniqueID: `customer-save-${selected.phone}`,
      });
    } catch {
      showToast({
        body: 'Could not save customer profile.',
        type: 'error',
        uniqueID: 'customer-save-error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const openEditBookingModal = (b: BookingRecord) => {
    setEditingBooking(b);
    setEditBookingStatus(b.status);
    setEditPaymentStatus(b.payment_status);
    setEditPaymentMethod(b.payment_method);
    setEditPaymentReference(b.payment_reference ?? '');
    setEditAmountPaid(b.amount_paid);
    setEditBookingRemark(b.payment_remark ?? '');
    const refErr = validatePaymentReference(
      editPaymentMethod,
      editPaymentReference,
    );
    if (refErr) {
      setEditBookingError(refErr);
      showToast({
        body: refErr,
        type: 'error',
        uniqueID: 'customer-booking-ref-required',
      });
      return;
    }
    setEditBookingError(null);
  };

  const handleQuickStatusChange = async (
    b: BookingRecord,
    nextStatus: BookingStatus,
  ) => {
    try {
      const updated = await updateBookingStatus({
        data: { id: b.id, status: nextStatus },
      });
      if (updated) {
        setHistory((prev) =>
          prev.map((item) => (item.id === b.id ? updated : item)),
        );
      }
      showToast({
        body: `Booking marked ${nextStatus}.`,
        uniqueID: 'customer-booking-status',
      });
    } catch (err) {
      showToast({
        body:
          err instanceof Error
            ? err.message
            : 'Failed to update booking status.',
        type: 'error',
        uniqueID: 'customer-booking-status-error',
      });
    }
  };

  const handleSaveBookingEdit = async () => {
    if (!editingBooking) return;
    const coveredByMembership = isMembershipCoveredBooking(editingBooking);
    if (!coveredByMembership) {
      const isRevertingPaid =
        editingBooking.payment_status === 'paid' &&
        (editPaymentStatus !== 'paid' ||
          editPaymentMethod !== editingBooking.payment_method);
      if (isRevertingPaid && !editBookingRemark.trim()) {
        const msg =
          'Remark is required when reverting or changing a paid booking.';
        setEditBookingError(msg);
        showToast({
          body: msg,
          type: 'error',
          uniqueID: 'customer-booking-remark-required',
        });
        return;
      }
      const refErr = validatePaymentReference(
        editPaymentMethod,
        editPaymentReference,
      );
      if (refErr) {
        setEditBookingError(refErr);
        showToast({
          body: refErr,
          type: 'error',
          uniqueID: 'customer-booking-ref-required',
        });
        return;
      }
    }
    setEditBookingError(null);
    setIsUpdatingBooking(true);
    try {
      let latest = editingBooking;
      if (editBookingStatus !== editingBooking.status) {
        latest = await updateBookingStatus({
          data: { id: editingBooking.id, status: editBookingStatus },
        });
      }
      if (!coveredByMembership) {
        const nextPaid =
          editPaymentStatus === 'paid'
            ? editingBooking.amount_total
            : editPaymentStatus === 'unpaid'
              ? 0
              : editAmountPaid;
        latest = await updateBookingPayment({
          data: {
            id: editingBooking.id,
            payment_status: editPaymentStatus,
            payment_method: editPaymentMethod,
            payment_reference:
              editPaymentMethod === 'cash'
                ? undefined
                : editPaymentReference.trim(),
            amount_paid: nextPaid,
            remark: editBookingRemark.trim() || undefined,
          },
        });
      }
      setHistory((prev) =>
        prev.map((item) => (item.id === editingBooking.id ? latest : item)),
      );
      setEditingBooking(null);
      showToast({
        body: 'Booking updated.',
        uniqueID: 'customer-booking-updated',
      });
    } catch (err) {
      showToast({
        body:
          err instanceof Error ? err.message : 'Failed to update booking.',
        type: 'error',
        uniqueID: 'customer-booking-update-error',
      });
    } finally {
      setIsUpdatingBooking(false);
    }
  };

  const handleConfirmDeleteBooking = async () => {
    if (!deletingBooking) return;
    setDeleteSubmitted(true);
    const trimmed = deleteRemark.trim();
    if (!trimmed) {
      showToast({
        body: 'Please enter a remark before deleting this booking.',
        type: 'error',
        uniqueID: 'customer-booking-delete-remark',
      });
      return;
    }
    setIsDeletingBooking(true);
    try {
      await deleteBooking({
        data: { id: deletingBooking.id, remark: trimmed },
      });
      setHistory((prev) =>
        prev.filter((item) => item.id !== deletingBooking.id),
      );
      if (selected) {
        const nextTotal = Math.max(0, selected.total_bookings - 1);
        setSelected({ ...selected, total_bookings: nextTotal });
        setCustomers((prev) =>
          prev.map((c) =>
            c.phone === selected.phone
              ? { ...c, total_bookings: nextTotal }
              : c,
          ),
        );
      }
      setDeletingBooking(null);
      setDeleteRemark('');
      showToast({
        body: 'Booking moved to Trash.',
        uniqueID: 'customer-booking-deleted',
      });
    } catch (err) {
      showToast({
        body:
          err instanceof Error ? err.message : 'Failed to delete booking.',
        type: 'error',
        uniqueID: 'customer-booking-delete-error',
      });
    } finally {
      setIsDeletingBooking(false);
    }
  };

  const columns: TableColumn<CustomerRow>[] = [
    {
      key: 'name',
      header: 'Customer',
      renderCell: (row) => (
        <HStack gap={3} vAlign="center">
          <Avatar name={row.name} size="sm" tooltip={false} />
          <VStack gap={0.5}>
            <Text type="body" weight="semibold">
              {row.name}
            </Text>
            <HStack gap={2} vAlign="center">
              <Link href={`tel:${row.phone}`} type="supporting" color="secondary">
                {row.phone}
              </Link>
              <Link
                href={`https://wa.me/${normalizePhoneForWhatsApp(row.phone)}`}
                label={`WhatsApp ${row.name}`}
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
      key: 'total_bookings',
      header: 'Bookings',
      renderCell: (row) => (
        <Text type="body">
          {row.total_bookings} ({row.confirmed_bookings} confirmed)
        </Text>
      ),
    },
    {
      key: 'total_spent',
      header: 'Total Paid',
      renderCell: (row) => (
        <Text type="body" weight="medium">
          NPR {row.total_spent}
        </Text>
      ),
    },
    {
      key: 'no_show_count',
      header: 'No-Shows',
      renderCell: (row) => (
        <Badge
          variant={row.no_show_count > 0 ? 'error' : 'neutral'}
          label={`${row.no_show_count} no-shows`}
        />
      ),
    },
    {
      key: 'private_note',
      header: 'Private Note',
      renderCell: (row) => (
        <Text type="supporting" color="secondary" maxLines={1}>
          {row.private_note || '—'}
        </Text>
      ),
    },
  ];

  return (
    <>
      <HStack width="100%" hAlign="end">
        <TextInput
          label="Search customers"
          isLabelHidden
          type="search"
          placeholder="Search name, phone, or note…"
          value={searchQuery}
          onChange={(val) => {
            setSearchQuery(val);
            setPage(1);
          }}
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
            const tr = target.closest('tbody tr') as HTMLTableRowElement | null;
            if (!tr) return;
            const row = paginatedCustomers[tr.sectionRowIndex];
            if (row) openCustomerModal(row);
          }}
        >
          <Table<CustomerRow>
            data={paginatedCustomers}
            columns={columns}
            idKey="phone"
            hasHover
            density="balanced"
            plugins={{ pagination: paginationPlugin }}
            emptyState={
              <EmptyState
                title="No customers found"
                description="Customers appear here automatically after their first booking."
                isCompact
              />
            }
          />
        </VStack>
      </Card>

      <Dialog
        isOpen={selected !== null}
        onOpenChange={(open) => {
          if (!open && !isSaving) setSelected(null);
        }}
        purpose="form"
        padding={6}
        width={640}
      >
        {selected && (
          <VStack gap={4} width="100%">
            <DialogHeader
              title={selected.name}
              subtitle={`${selected.phone} · ${selected.total_bookings} bookings`}
              onOpenChange={(open) => {
                if (!open && !isSaving) setSelected(null);
              }}
            />

            <NumberInput
              label="No-show count"
              value={editNoShows}
              onChange={setEditNoShows}
              min={0}
              isIntegerOnly
              hasNumberSteppers
              width={180}
            />

            <TextInput
              label="Private staff note"
              placeholder="e.g. Always pays late, prefers Court 2"
              value={editNote}
              onChange={setEditNote}
            />

            <Divider />

            <VStack gap={2}>
              <Text type="label" weight="semibold">
                Recent booking history
              </Text>
              {isLoadingHistory ? (
                <Text type="supporting" color="secondary">
                  Loading history…
                </Text>
              ) : history.length === 0 ? (
                <Text type="supporting" color="secondary">
                  No bookings found.
                </Text>
              ) : (
                <VStack gap={1.5} width="100%">
                  {history.slice(0, 6).map((b) => (
                    <HStack
                      key={b.id}
                      hAlign="between"
                      vAlign="center"
                      gap={2}
                      width="100%"
                    >
                      <Button
                        variant="ghost"
                        size="sm"
                        label={`${b.booking_date} · ${b.court_name} (${formatHourRange(b.start_hour, b.end_hour)})`}
                        onClick={() => openEditBookingModal(b)}
                      />
                      <HStack gap={1.5} vAlign="center">
                        <Badge
                          variant={
                            b.status === 'confirmed'
                              ? 'success'
                              : b.status === 'cancelled'
                                ? 'error'
                                : 'warning'
                          }
                          label={b.status}
                        />
                        {isMembershipCoveredBooking(b) ? (
                          <Badge variant="info" label="Covered by membership" />
                        ) : (
                          <Badge
                            variant={
                              b.payment_status === 'paid'
                                ? 'success'
                                : b.payment_status === 'advance_paid'
                                  ? 'warning'
                                  : 'neutral'
                            }
                            label={
                              b.payment_status === 'paid'
                                ? 'Paid'
                                : b.payment_status === 'advance_paid'
                                  ? 'Adv'
                                  : 'Unpaid'
                            }
                          />
                        )}
                        <DropdownMenu
                          alignment="end"
                          renderTrigger={(triggerProps) => (
                            <IconButton
                              {...triggerProps}
                              label={`Actions for booking ${b.booking_date}`}
                              icon={<MoreVertical size={14} />}
                              variant="ghost"
                              size="sm"
                            />
                          )}
                          items={[
                            {
                              id: 'edit',
                              label: 'Edit booking',
                              icon: <Pencil size={14} />,
                              onClick: () => openEditBookingModal(b),
                            },
                            ...(b.status !== 'confirmed'
                              ? [
                                  {
                                    id: 'confirm',
                                    label: 'Confirm',
                                    icon: <CheckCircle2 size={14} />,
                                    onClick: () =>
                                      handleQuickStatusChange(b, 'confirmed'),
                                  },
                                ]
                              : []),
                            ...(b.status !== 'pending'
                              ? [
                                  {
                                    id: 'pending',
                                    label: 'Mark pending',
                                    icon: <Clock size={14} />,
                                    onClick: () =>
                                      handleQuickStatusChange(b, 'pending'),
                                  },
                                ]
                              : []),
                            ...(b.status !== 'cancelled'
                              ? [
                                  {
                                    id: 'cancel',
                                    label: 'Cancel booking',
                                    icon: <XCircle size={14} />,
                                    onClick: () =>
                                      handleQuickStatusChange(b, 'cancelled'),
                                  },
                                ]
                              : []),
                            {
                              id: 'delete',
                              label: 'Delete with remark',
                              icon: <Trash2 size={14} />,
                              onClick: () => {
                                setDeletingBooking(b);
                                setDeleteRemark('');
                                setDeleteSubmitted(false);
                              },
                            },
                          ]}
                        />
                      </HStack>
                    </HStack>
                  ))}
                </VStack>
              )}
            </VStack>

            <HStack gap={2} hAlign="end">
              <Button
                label="Close"
                variant="secondary"
                isDisabled={isSaving}
                onClick={() => setSelected(null)}
              />
              <Button
                label="Save profile"
                variant="primary"
                isLoading={isSaving}
                onClick={handleSaveProfile}
              />
            </HStack>
          </VStack>
        )}
      </Dialog>

      <Dialog
        isOpen={editingBooking !== null}
        onOpenChange={(open) => {
          if (!open && !isUpdatingBooking) setEditingBooking(null);
        }}
        purpose="form"
        padding={6}
        width={440}
        maxHeight="65dvh"
      >
        {editingBooking && (
          <VStack gap={4} width="100%">
            <DialogHeader
              title="Edit booking"
              subtitle={`${editingBooking.booking_date} · ${editingBooking.court_name} (${formatHourRange(editingBooking.start_hour, editingBooking.end_hour)})`}
              onOpenChange={(open) => {
                if (!open && !isUpdatingBooking) setEditingBooking(null);
              }}
            />
            <Selector
              label="Booking status"
              value={editBookingStatus}
              onChange={(value) => {
                if (value) setEditBookingStatus(value as BookingStatus);
              }}
              options={[
                { value: 'confirmed', label: 'Confirmed' },
                { value: 'pending', label: 'Pending' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
              width="100%"
            />
            {isMembershipCoveredBooking(editingBooking) ? (
              <HStack gap={2} vAlign="center">
                <Badge variant="info" label="Covered by membership" />
                <Text type="supporting" color="secondary">
                  Money payment cannot be edited for membership bookings.
                </Text>
              </HStack>
            ) : (
              <>
                <HStack gap={3} width="100%">
                  <Selector
                    label="Payment status"
                    value={editPaymentStatus}
                    onChange={(value) => {
                      if (value) setEditPaymentStatus(value as PaymentStatus);
                    }}
                    options={[
                      { value: 'unpaid', label: 'Unpaid' },
                      { value: 'advance_paid', label: 'Advance paid' },
                      { value: 'paid', label: 'Paid in full' },
                    ]}
                    width="100%"
                  />
                  <Selector
                    label="Payment method"
                    value={editPaymentMethod}
                    onChange={(value) => {
                      if (
                        value === 'cash' ||
                        value === 'fonepay' ||
                        value === 'bank'
                      ) {
                        setEditPaymentMethod(value);
                        if (value === 'cash') setEditPaymentReference('');
                        if (editBookingError) setEditBookingError(null);
                      }
                    }}
                    options={PAYMENT_METHOD_OPTIONS}
                    width="100%"
                  />
                </HStack>
                {editPaymentMethod !== 'cash' && (
                  <TextInput
                    label="Reference number"
                    description="5–10 characters"
                    placeholder="e.g. FP123456"
                    value={editPaymentReference}
                    maxLength={10}
                    onChange={(val) => {
                      setEditPaymentReference(val);
                      if (editBookingError) setEditBookingError(null);
                    }}
                    isRequired
                    status={
                      editBookingError &&
                      editBookingError.toLowerCase().includes('reference')
                        ? { type: 'error', message: editBookingError }
                        : undefined
                    }
                    width="100%"
                  />
                )}
                {editPaymentStatus === 'advance_paid' && (
                  <NumberInput
                    label="Advance paid (NPR)"
                    value={editAmountPaid}
                    onChange={setEditAmountPaid}
                    min={0}
                    max={editingBooking.amount_total}
                    isIntegerOnly
                    hasNumberSteppers
                    width="100%"
                  />
                )}
              </>
            )}
            <TextInput
              label="Remark"
              placeholder="Optional note (required if reverting a paid booking)"
              value={editBookingRemark}
              onChange={(val) => {
                setEditBookingRemark(val);
                if (editBookingError) setEditBookingError(null);
              }}
              status={
                editBookingError
                  ? { type: 'error', message: editBookingError }
                  : undefined
              }
              width="100%"
            />
            <HStack gap={2} hAlign="end" width="100%">
              <Button
                label="Cancel"
                variant="secondary"
                isDisabled={isUpdatingBooking}
                onClick={() => setEditingBooking(null)}
              />
              <Button
                label="Save changes"
                variant="primary"
                isLoading={isUpdatingBooking}
                onClick={handleSaveBookingEdit}
              />
            </HStack>
          </VStack>
        )}
      </Dialog>

      <Dialog
        isOpen={deletingBooking !== null}
        onOpenChange={(open) => {
          if (!open && !isDeletingBooking) {
            setDeletingBooking(null);
            setDeleteRemark('');
          }
        }}
        purpose="form"
        padding={6}
        width={420}
        maxHeight="65dvh"
      >
        {deletingBooking && (
          <VStack gap={4} width="100%">
            <DialogHeader
              title="Move booking to Trash"
              subtitle={`${deletingBooking.booking_date} · ${deletingBooking.court_name} (${formatHourRange(deletingBooking.start_hour, deletingBooking.end_hour)})`}
              onOpenChange={(open) => {
                if (!open && !isDeletingBooking) {
                  setDeletingBooking(null);
                  setDeleteRemark('');
                }
              }}
            />
            <TextInput
              label="Remark (required)"
              placeholder="e.g. Customer requested cancellation, duplicate booking"
              value={deleteRemark}
              onChange={setDeleteRemark}
              isRequired
              status={
                deleteSubmitted && !deleteRemark.trim()
                  ? {
                      type: 'error',
                      message: 'Please enter a remark before deleting.',
                    }
                  : undefined
              }
              width="100%"
            />
            <HStack gap={2} hAlign="end" width="100%">
              <Button
                label="Keep booking"
                variant="secondary"
                isDisabled={isDeletingBooking}
                onClick={() => {
                  setDeletingBooking(null);
                  setDeleteRemark('');
                }}
              />
              <Button
                label="Move to Trash"
                variant="destructive"
                isLoading={isDeletingBooking}
                onClick={handleConfirmDeleteBooking}
              />
            </HStack>
          </VStack>
        )}
      </Dialog>
    </>
  );
}
