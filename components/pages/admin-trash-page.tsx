'use client';

import { useState } from 'react';
import { MoreVertical, RotateCcw, Trash2 } from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Table, pixel, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import {
  permanentlyDeleteBooking,
  restoreBooking,
  type BookingRecord,
} from '../../src/lib/admin-server';
import { AdminShell } from './admin-shell';

type TrashRow = Record<string, unknown> & BookingRecord;

function formatHourRange(start: number, end: number): string {
  const fmt = (h: number) => ({
    n: h % 12 === 0 ? 12 : h % 12,
    p: h >= 12 ? 'PM' : 'AM',
  });
  const a = fmt(start);
  const b = fmt(end);
  return a.p === b.p ? `${a.n}–${b.n} ${b.p}` : `${a.n} ${a.p}–${b.n} ${b.p}`;
}

export interface AdminTrashPageProps {
  userEmail: string;
  initialBookings: BookingRecord[];
}

export function AdminTrashPage({
  userEmail,
  initialBookings,
}: AdminTrashPageProps) {
  const showToast = useToast();
  const [bookings, setBookings] = useState<BookingRecord[]>(initialBookings);
  const [bookingToPurge, setBookingToPurge] = useState<BookingRecord | null>(
    null,
  );
  const [isPurging, setIsPurging] = useState(false);
  const [detailBooking, setDetailBooking] = useState<BookingRecord | null>(
    null,
  );

  const handleRestore = async (booking: BookingRecord) => {
    try {
      await restoreBooking({ data: { id: booking.id } });
      setBookings((prev) => prev.filter((item) => item.id !== booking.id));
      showToast({
        body: `Restored booking for ${booking.customer_name}`,
        uniqueID: `trash-restore-${booking.id}`,
      });
    } catch {
      showToast({
        body: 'Could not restore booking.',
        type: 'error',
        uniqueID: 'trash-restore-error',
      });
    }
  };

  const handleConfirmPurge = async () => {
    if (!bookingToPurge) return;
    setIsPurging(true);
    try {
      await permanentlyDeleteBooking({ data: { id: bookingToPurge.id } });
      setBookings((prev) =>
        prev.filter((item) => item.id !== bookingToPurge.id),
      );
      showToast({
        body: `Permanently deleted booking for ${bookingToPurge.customer_name}`,
        uniqueID: `trash-purge-${bookingToPurge.id}`,
      });
      setBookingToPurge(null);
    } catch {
      showToast({
        body: 'Could not permanently delete booking.',
        type: 'error',
        uniqueID: 'trash-purge-error',
      });
    } finally {
      setIsPurging(false);
    }
  };

  const columns: TableColumn<TrashRow>[] = [
    {
      key: 'booking_date',
      header: 'Date',
      renderCell: (row) => <Text type="body">{row.booking_date}</Text>,
    },
    {
      key: 'start_hour',
      header: 'Time',
      renderCell: (row) => (
        <Text type="body">{formatHourRange(row.start_hour, row.end_hour)}</Text>
      ),
    },
    {
      key: 'court_name',
      header: 'Court',
      renderCell: (row) => (
        <Text type="body" weight="medium">
          {row.court_name}
        </Text>
      ),
    },
    {
      key: 'customer_name',
      header: 'Customer',
      renderCell: (row) => (
        <Text type="body" weight="semibold">
          {row.customer_name}
        </Text>
      ),
    },
    {
      key: 'deleted_by',
      header: 'Deleted By',
      renderCell: (row) => (
        <Badge variant="neutral" label={row.deleted_by || 'admin'} />
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'end',
      width: pixel(80),
      renderCell: (row) => (
        <HStack hAlign="end">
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
                id: 'restore',
                label: 'Restore booking',
                icon: <RotateCcw size={16} />,
                onClick: () => handleRestore(row),
              },
              { type: 'divider' },
              {
                id: 'purge',
                label: 'Delete permanently',
                variant: 'destructive',
                icon: <Trash2 size={16} />,
                onClick: () => setBookingToPurge(row),
              },
            ]}
          />
        </HStack>
      ),
    },
  ];

  return (
    <AdminShell
      userEmail={userEmail}
      activeSection="trash"
      title="Trash"
      subtitle="Soft-deleted bookings can be restored or permanently removed."
    >
      <Card padding={0} width="100%" className="fc-stat-card">
        <VStack
          isScrollable
          width="100%"
          onClick={(e) => {
            const target = e.target as HTMLElement;
            if (
              target.closest(
                'button, a, [role="menuitem"], [role="menu"], input, select',
              )
            ) {
              return;
            }
            const tr = target.closest('tbody tr') as HTMLTableRowElement | null;
            if (!tr) return;
            const row = bookings[tr.sectionRowIndex];
            if (row) {
              setDetailBooking(row);
            }
          }}
        >
          <Table<TrashRow>
            data={bookings as TrashRow[]}
            columns={columns}
            idKey="id"
            hasHover
            density="balanced"
            emptyState={
              <EmptyState
                title="Trash is empty"
                description="Soft-deleted bookings will appear here."
                isCompact
              />
            }
          />
        </VStack>
      </Card>

      <Dialog
        isOpen={bookingToPurge !== null}
        onOpenChange={(open) => {
          if (!open && !isPurging) {
            setBookingToPurge(null);
          }
        }}
        purpose="required"
        padding={6}
        width={420}
      >
        <VStack gap={4}>
          <DialogHeader
            title="Permanently delete booking?"
            subtitle={
              bookingToPurge
                ? `${bookingToPurge.customer_name} · ${bookingToPurge.court_name} (${bookingToPurge.booking_date})`
                : undefined
            }
            onOpenChange={(open) => {
              if (!open && !isPurging) {
                setBookingToPurge(null);
              }
            }}
          />

          <Text type="body" color="secondary">
            This action cannot be undone and will be recorded in the immutable
            audit logs.
          </Text>

          <HStack gap={2} hAlign="end">
            <Button
              label="Cancel"
              variant="secondary"
              isDisabled={isPurging}
              onClick={() => setBookingToPurge(null)}
            />
            <Button
              label="Delete permanently"
              variant="destructive"
              isLoading={isPurging}
              onClick={handleConfirmPurge}
            />
          </HStack>
        </VStack>
      </Dialog>

      <Dialog
        isOpen={detailBooking !== null}
        onOpenChange={(open) => {
          if (!open) setDetailBooking(null);
        }}
        purpose="info"
        padding={6}
        width={640}
      >
        {detailBooking && (
          <VStack gap={4}>
            <DialogHeader
              title={detailBooking.customer_name}
              subtitle={`${detailBooking.court_name} · ${detailBooking.booking_date}`}
              onOpenChange={(open) => {
                if (!open) setDetailBooking(null);
              }}
            />

            <VStack gap={3}>
              <HStack hAlign="between" vAlign="center">
                <Text type="supporting" color="secondary">
                  Time slot
                </Text>
                <Text type="body" weight="semibold">
                  {formatHourRange(
                    detailBooking.start_hour,
                    detailBooking.end_hour,
                  )}
                </Text>
              </HStack>

              <HStack hAlign="between" vAlign="center">
                <Text type="supporting" color="secondary">
                  Phone
                </Text>
                <Text type="body">{detailBooking.customer_phone || '—'}</Text>
              </HStack>

              <HStack hAlign="between" vAlign="center">
                <Text type="supporting" color="secondary">
                  Payment
                </Text>
                <Text type="body">
                  {detailBooking.payment_status} ({detailBooking.payment_method}
                  ) · NPR {detailBooking.amount_total}
                </Text>
              </HStack>

              <HStack hAlign="between" vAlign="center">
                <Text type="supporting" color="secondary">
                  Deleted by
                </Text>
                <Badge
                  variant="neutral"
                  label={detailBooking.deleted_by || 'admin'}
                />
              </HStack>

              {detailBooking.deleted_at && (
                <HStack hAlign="between" vAlign="center">
                  <Text type="supporting" color="secondary">
                    Deleted at
                  </Text>
                  <Text type="supporting" color="secondary">
                    {new Date(detailBooking.deleted_at).toLocaleString()}
                  </Text>
                </HStack>
              )}
            </VStack>

            <HStack gap={2} hAlign="end">
              <Button
                label="Close"
                variant="secondary"
                onClick={() => setDetailBooking(null)}
              />
              <Button
                label="Restore booking"
                variant="primary"
                onClick={() => {
                  const target = detailBooking;
                  setDetailBooking(null);
                  handleRestore(target);
                }}
              />
            </HStack>
          </VStack>
        )}
      </Dialog>
    </AdminShell>
  );
}
