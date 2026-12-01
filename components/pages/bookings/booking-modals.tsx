'use client';

import { memo } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  MessageCircle,
  Phone,
  X,
} from 'lucide-react';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { Card } from '@astryxdesign/core/Card';
import { DateInput } from '@astryxdesign/core/DateInput';
import type { DateRange } from '@astryxdesign/core/DateRangeInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import type {
  BookingRecord,
  BookingStatus,
  CustomerQuickMatch,
  MembershipRecord,
  PaymentMethod,
  PaymentStatus,
} from '../../../src/lib/admin-server';
import {
  PAYMENT_METHOD_OPTIONS,
  buildWhatsAppReminderUrl,
  formatHourRange,
  isMembershipCoveredBooking,
} from '../../../src/lib/booking-helpers';
import {
  BookingCreateFormFields,
  getLocalTodayIso,
  type SelectOptionItem,
} from './booking-form-fields';

export type { SelectOptionItem };

interface BookingModalsProps {
  courts: string[];
  formatDisplayDate: (iso: string) => string;
  formatPaymentMethod: (m: PaymentMethod) => string;
  // New booking modal
  isCreateOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
  bookingDate: string;
  onBookingDateChange: (date: string) => void;
  courtName: string;
  onCourtNameChange: (court: string) => void;
  repeatWeeks: string;
  onRepeatWeeksChange: (weeks: string) => void;
  customRepeatDates: string[];
  onToggleCustomRepeatDate: (date: string) => void;
  dateRange: DateRange | null;
  onDateRangeChange: (range: DateRange | null) => void;
  excludedRangeDates: string[];
  onToggleExcludeRangeDate: (date: string) => void;
  startHour: string;
  onStartHourChange: (hour: string) => void;
  endHour: string;
  onEndHourChange: (hour: string) => void;
  startHourOptions: SelectOptionItem[];
  endHourOptions: SelectOptionItem[];
  customerName: string;
  onCustomerNameChange: (name: string) => void;
  customerPhone: string;
  onCustomerPhoneChange: (phone: string) => void;
  status: BookingStatus;
  onStatusChange: (status: BookingStatus) => void;
  paymentStatus: PaymentStatus;
  onPaymentStatusChange: (status: PaymentStatus) => void;
  paymentMethod: PaymentMethod;
  onPaymentMethodChange: (method: PaymentMethod) => void;
  paymentReference: string;
  onPaymentReferenceChange: (ref: string) => void;
  advanceAmount: number;
  onAdvanceAmountChange: (amount: number) => void;
  calculatedTotalAmount: number;
  modalTotalAmount: number;
  isCustomTotal: boolean;
  onTotalAmountChange: (amount: number) => void;
  isSaving: boolean;
  createSubmitted: boolean;
  createError: string | null;
  onCreate: () => void;
  matchedMembership: MembershipRecord | null;
  useMembershipHours: boolean;
  onUseMembershipHoursChange: (use: boolean) => void;
  totalMembershipHoursNeeded: number;
  customerMatches: CustomerQuickMatch[];
  customerSearchField: 'name' | 'phone' | null;
  onSelectCustomerMatch: (match: CustomerQuickMatch) => void;
  // Block slot modal
  isBlockOpen: boolean;
  onBlockOpenChange: (open: boolean) => void;
  blockDate: string;
  onBlockDateChange: (date: string) => void;
  blockCourt: string;
  onBlockCourtChange: (court: string) => void;
  blockStartHour: string;
  onBlockStartHourChange: (hour: string) => void;
  blockEndHour: string;
  onBlockEndHourChange: (hour: string) => void;
  blockReason: string;
  onBlockReasonChange: (reason: string) => void;
  hourOptionsAll: SelectOptionItem[];
  endHourOptionsAll: SelectOptionItem[];
  isBlocking: boolean;
  blockError: string | null;
  onCreateBlock: () => void;
  // Payment edit modal
  paymentTarget: BookingRecord | null;
  onClosePayment: () => void;
  editPayStatus: PaymentStatus;
  onEditPayStatusChange: (status: PaymentStatus) => void;
  editPayMethod: PaymentMethod;
  onEditPayMethodChange: (method: PaymentMethod) => void;
  editPayReference: string;
  onEditPayReferenceChange: (ref: string) => void;
  editAmountPaid: number;
  onEditAmountPaidChange: (amount: number) => void;
  editPayRemark: string;
  onEditPayRemarkChange: (remark: string) => void;
  isUpdatingPayment: boolean;
  paymentError: string | null;
  onSavePayment: () => void;
  // Cancel modal
  bookingToDelete: BookingRecord | null;
  onCloseDelete: () => void;
  isDeleting: boolean;
  onConfirmDelete: () => void;
  // Detail modal
  detailBooking: BookingRecord | null;
  onCloseDetail: () => void;
  onToggleDetailStatus: (booking: BookingRecord) => void;
  onEditDetailPayment: (booking: BookingRecord) => void;
  onSendDetailReminder: (booking: BookingRecord) => void;
  onDeleteFromDetail: (booking: BookingRecord) => void;
}

export const BookingModals = memo(function BookingModals(
  props: BookingModalsProps,
) {
  const {
    courts,
    formatDisplayDate,
    formatPaymentMethod,
    isCreateOpen,
    onCreateOpenChange,
    bookingDate,
    onBookingDateChange,
    courtName,
    onCourtNameChange,
    repeatWeeks,
    onRepeatWeeksChange,
    customRepeatDates,
    onToggleCustomRepeatDate,
    dateRange,
    onDateRangeChange,
    excludedRangeDates,
    onToggleExcludeRangeDate,
    startHour,
    onStartHourChange,
    endHour,
    onEndHourChange,
    startHourOptions,
    endHourOptions,
    customerName,
    onCustomerNameChange,
    customerPhone,
    onCustomerPhoneChange,
    status,
    onStatusChange,
    paymentStatus,
    onPaymentStatusChange,
    paymentMethod,
    onPaymentMethodChange,
    paymentReference,
    onPaymentReferenceChange,
    advanceAmount,
    onAdvanceAmountChange,
    calculatedTotalAmount,
    modalTotalAmount,
    isCustomTotal,
    onTotalAmountChange,
    isSaving,
    createSubmitted,
    createError,
    onCreate,
    matchedMembership,
    useMembershipHours,
    onUseMembershipHoursChange,
    totalMembershipHoursNeeded,
    customerMatches,
    customerSearchField,
    onSelectCustomerMatch,
    isBlockOpen,
    onBlockOpenChange,
    blockDate,
    onBlockDateChange,
    blockCourt,
    onBlockCourtChange,
    blockStartHour,
    onBlockStartHourChange,
    blockEndHour,
    onBlockEndHourChange,
    blockReason,
    onBlockReasonChange,
    hourOptionsAll,
    endHourOptionsAll,
    isBlocking,
    blockError,
    onCreateBlock,
    paymentTarget,
    onClosePayment,
    editPayStatus,
    onEditPayStatusChange,
    editPayMethod,
    onEditPayMethodChange,
    editPayReference,
    onEditPayReferenceChange,
    editAmountPaid,
    onEditAmountPaidChange,
    editPayRemark,
    onEditPayRemarkChange,
    isUpdatingPayment,
    paymentError,
    onSavePayment,
    bookingToDelete,
    onCloseDelete,
    isDeleting,
    onConfirmDelete,
    detailBooking,
    onCloseDetail,
    onToggleDetailStatus,
    onEditDetailPayment,
    onSendDetailReminder,
    onDeleteFromDetail,
  } = props;
  const todayIso = getLocalTodayIso();

  return (
    <>
      <Dialog
        isOpen={isCreateOpen}
        onOpenChange={onCreateOpenChange}
        purpose="form"
        padding={6}
        width={640}
        maxHeight="90dvh"
      >
        <VStack gap={3} width="100%" className="fc-dialog-shell">
          <DialogHeader
            title="New booking"
            subtitle={
              useMembershipHours && matchedMembership
                ? `${formatDisplayDate(bookingDate)} · Membership (${totalMembershipHoursNeeded} hrs)`
                : `${formatDisplayDate(bookingDate)} · NPR ${modalTotalAmount}`
            }
            onOpenChange={onCreateOpenChange}
          />

          <VStack gap={3} width="100%" className="fc-dialog-body">
            <BookingCreateFormFields
              courts={courts}
              formatDisplayDate={formatDisplayDate}
              bookingDate={bookingDate}
              onBookingDateChange={onBookingDateChange}
              courtName={courtName}
              onCourtNameChange={onCourtNameChange}
              repeatWeeks={repeatWeeks}
              onRepeatWeeksChange={onRepeatWeeksChange}
              customRepeatDates={customRepeatDates}
              onToggleCustomRepeatDate={onToggleCustomRepeatDate}
              dateRange={dateRange}
              onDateRangeChange={onDateRangeChange}
              excludedRangeDates={excludedRangeDates}
              onToggleExcludeRangeDate={onToggleExcludeRangeDate}
              startHour={startHour}
              onStartHourChange={onStartHourChange}
              endHour={endHour}
              onEndHourChange={onEndHourChange}
              startHourOptions={startHourOptions}
              endHourOptions={endHourOptions}
              customerName={customerName}
              onCustomerNameChange={onCustomerNameChange}
              customerPhone={customerPhone}
              onCustomerPhoneChange={onCustomerPhoneChange}
              status={status}
              onStatusChange={onStatusChange}
              paymentStatus={paymentStatus}
              onPaymentStatusChange={onPaymentStatusChange}
              paymentMethod={paymentMethod}
              onPaymentMethodChange={onPaymentMethodChange}
              paymentReference={paymentReference}
              onPaymentReferenceChange={onPaymentReferenceChange}
              advanceAmount={advanceAmount}
              onAdvanceAmountChange={onAdvanceAmountChange}
              calculatedTotalAmount={calculatedTotalAmount}
              modalTotalAmount={modalTotalAmount}
              isCustomTotal={isCustomTotal}
              onTotalAmountChange={onTotalAmountChange}
              createSubmitted={createSubmitted}
              createError={createError}
              matchedMembership={matchedMembership}
              useMembershipHours={useMembershipHours}
              onUseMembershipHoursChange={onUseMembershipHoursChange}
              totalMembershipHoursNeeded={totalMembershipHoursNeeded}
              customerMatches={customerMatches}
              customerSearchField={customerSearchField}
              onSelectCustomerMatch={onSelectCustomerMatch}
            />
          </VStack>

          <HStack gap={2} hAlign="end" width="100%" className="fc-dialog-footer">
            <Button
              label="Cancel"
              variant="secondary"
              onClick={() => onCreateOpenChange(false)}
            />
            <Button
              label="Save booking"
              variant="primary"
              isLoading={isSaving}
              onClick={onCreate}
            />
          </HStack>
        </VStack>
      </Dialog>

      <Dialog
        isOpen={isBlockOpen}
        onOpenChange={onBlockOpenChange}
        purpose="form"
        padding={6}
        width={640}
      >
        <VStack gap={4} width="100%">
          <DialogHeader
            title="Block court slot"
            subtitle="Close a court for maintenance, holiday, or private event."
            onOpenChange={onBlockOpenChange}
          />

          <DateInput
            label="Date"
            value={blockDate as ISODateString}
            min={todayIso}
            onChange={(next) => {
              if (next) onBlockDateChange(next);
            }}
            presentation="popover"
            width="100%"
          />

          <Selector
            label="Court"
            value={blockCourt}
            onChange={(value) => {
              if (value) onBlockCourtChange(value);
            }}
            options={courts.map((c) => ({ value: c, label: c }))}
          />

          <HStack gap={3} width="100%">
            <Selector
              label="From"
              value={blockStartHour}
              onChange={(value) => {
                if (value) onBlockStartHourChange(value);
              }}
              options={hourOptionsAll}
              width="100%"
            />
            <Selector
              label="To"
              value={blockEndHour}
              onChange={(value) => {
                if (value) onBlockEndHourChange(value);
              }}
              options={endHourOptionsAll}
              width="100%"
            />
          </HStack>

          <TextInput
            label="Reason"
            placeholder="e.g. Turf maintenance, Holiday, Private event"
            value={blockReason}
            onChange={onBlockReasonChange}
          />

          {blockError && (
            <Banner status="error" container="card" title={blockError} />
          )}

          <HStack gap={2} hAlign="end">
            <Button
              label="Cancel"
              variant="secondary"
              onClick={() => onBlockOpenChange(false)}
            />
            <Button
              label="Block slot"
              variant="destructive"
              isLoading={isBlocking}
              onClick={onCreateBlock}
            />
          </HStack>
        </VStack>
      </Dialog>

      <Dialog
        isOpen={paymentTarget !== null}
        onOpenChange={(open) => {
          if (!open && !isUpdatingPayment) {
            onClosePayment();
          }
        }}
        purpose="form"
        padding={6}
        width={380}
        maxHeight="65dvh"
      >
        <VStack gap={3} width="100%">
          <DialogHeader
            title="Update payment"
            subtitle={
              paymentTarget
                ? `${paymentTarget.customer_name} · Total NPR ${paymentTarget.amount_total}`
                : undefined
            }
            onOpenChange={(open) => {
              if (!open && !isUpdatingPayment) {
                onClosePayment();
              }
            }}
          />

          <HStack gap={2} width="100%">
            <Selector
              label="Status"
              value={editPayStatus}
              onChange={(value) => {
                if (
                  value === 'paid' ||
                  value === 'unpaid' ||
                  value === 'advance_paid'
                ) {
                  onEditPayStatusChange(value);
                }
              }}
              options={[
                { value: 'unpaid', label: 'Unpaid' },
                { value: 'advance_paid', label: 'Advance paid' },
                { value: 'paid', label: 'Paid' },
              ]}
              width="100%"
            />

            <Selector
              label="Method"
              value={editPayMethod}
              onChange={(value) => {
                if (
                  value === 'cash' ||
                  value === 'fonepay' ||
                  value === 'bank'
                ) {
                  onEditPayMethodChange(value);
                }
              }}
              options={PAYMENT_METHOD_OPTIONS}
              width="100%"
            />
          </HStack>

          {editPayMethod !== 'cash' && (
            <TextInput
              label="Reference number"
              description="5–10 characters"
              placeholder="e.g. FP123456"
              value={editPayReference}
              maxLength={10}
              onChange={onEditPayReferenceChange}
              isRequired
              status={
                paymentError &&
                paymentError.toLowerCase().includes('reference')
                  ? { type: 'error', message: paymentError }
                  : undefined
              }
              width="100%"
            />
          )}

          {editPayStatus === 'advance_paid' && paymentTarget && (
            <NumberInput
              label="Advance amount paid (NPR)"
              value={editAmountPaid}
              onChange={onEditAmountPaidChange}
              min={0}
              max={paymentTarget.amount_total}
              isIntegerOnly
            />
          )}

          <TextInput
            label="Remark"
            description={
              paymentTarget?.payment_status === 'paid'
                ? 'Required when reverting or changing a paid booking.'
                : 'Optional note for the audit log.'
            }
            placeholder="e.g. Customer refunded / Switched to Fonepay"
            value={editPayRemark}
            onChange={onEditPayRemarkChange}
            isRequired={
              paymentTarget?.payment_status === 'paid' &&
              (editPayStatus !== 'paid' ||
                editPayMethod !== paymentTarget.payment_method)
            }
            status={
              paymentError &&
              !paymentError.toLowerCase().includes('reference')
                ? { type: 'error', message: paymentError }
                : undefined
            }
          />

          <HStack gap={2} hAlign="end">
            <Button
              label="Cancel"
              variant="secondary"
              isDisabled={isUpdatingPayment}
              onClick={onClosePayment}
            />
            <Button
              label="Save payment"
              variant="primary"
              isLoading={isUpdatingPayment}
              onClick={onSavePayment}
            />
          </HStack>
        </VStack>
      </Dialog>

      <Dialog
        isOpen={bookingToDelete !== null}
        onOpenChange={(open) => {
          if (!open && !isDeleting) {
            onCloseDelete();
          }
        }}
        purpose="required"
        padding={6}
        width={420}
        maxHeight="65dvh"
      >
        <VStack gap={4} width="100%">
          <DialogHeader
            title="Cancel booking?"
            subtitle={
              bookingToDelete
                ? `${bookingToDelete.customer_name} · ${bookingToDelete.court_name} (${formatHourRange(bookingToDelete.start_hour, bookingToDelete.end_hour)})`
                : undefined
            }
            onOpenChange={(open) => {
              if (!open && !isDeleting) {
                onCloseDelete();
              }
            }}
          />

          <Text type="body" color="secondary">
            This will move the booking to Trash. You can restore it later if
            needed.
          </Text>

          <HStack gap={2} hAlign="end">
            <Button
              label="Keep booking"
              variant="secondary"
              isDisabled={isDeleting}
              onClick={onCloseDelete}
            />
            <Button
              label="Cancel booking"
              variant="destructive"
              isLoading={isDeleting}
              onClick={onConfirmDelete}
            />
          </HStack>
        </VStack>
      </Dialog>

      <Dialog
        isOpen={detailBooking !== null}
        onOpenChange={(open) => {
          if (!open) onCloseDetail();
        }}
        purpose="info"
        padding={6}
        width={640}
      >
        {detailBooking && (
          <VStack gap={4} width="100%">
            <HStack hAlign="between" vAlign="center" gap={3} width="100%">
              <HStack gap={3} vAlign="center">
                <Avatar name={detailBooking.customer_name} size="md" />
                <VStack gap={0}>
                  <Heading level={3}>{detailBooking.customer_name}</Heading>
                  <Text type="supporting" color="secondary">
                    {detailBooking.customer_phone}
                  </Text>
                </VStack>
                {detailBooking.membership_id &&
                  (detailBooking.membership_hours_used ?? 0) > 0 && (
                    <Badge
                      label={`Membership · ${detailBooking.membership_hours_used} hrs`}
                      variant="info"
                    />
                  )}
              </HStack>
              <HStack gap={1.5} vAlign="center">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Phone size={14} />}
                  label="Call"
                  href={`tel:${detailBooking.customer_phone}`}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  isIconOnly
                  icon={<MessageCircle size={15} />}
                  label="Message on WhatsApp"
                  href={buildWhatsAppReminderUrl(
                    detailBooking,
                    detailBooking.status === 'confirmed'
                      ? 'pregame'
                      : 'confirmed',
                  )}
                  target="_blank"
                />
                <IconButton
                  icon={<X size={16} />}
                  label="Close booking details"
                  variant="ghost"
                  size="sm"
                  onClick={onCloseDetail}
                />
              </HStack>
            </HStack>

            <Divider />

            <VStack gap={2} width="100%">
              <HStack hAlign="between" vAlign="center" gap={3} width="100%">
                <Heading level={2}>
                  {formatHourRange(
                    detailBooking.start_hour,
                    detailBooking.end_hour,
                  )}
                </Heading>
                <Badge
                  variant={
                    detailBooking.status === 'confirmed' ? 'success' : 'warning'
                  }
                  label={
                    detailBooking.status === 'confirmed'
                      ? 'Confirmed'
                      : 'Pending'
                  }
                />
              </HStack>
              <HStack hAlign="between" vAlign="center" gap={2} width="100%">
                <HStack gap={2} vAlign="center">
                  <Badge variant="neutral" label={detailBooking.court_name} />
                  <Text type="supporting" color="secondary">
                    {formatDisplayDate(detailBooking.booking_date)} ·{' '}
                    {detailBooking.end_hour - detailBooking.start_hour}{' '}
                    {detailBooking.end_hour - detailBooking.start_hour === 1
                      ? 'hour'
                      : 'hours'}
                    {detailBooking.series_id ? ' · Recurring' : ''}
                  </Text>
                </HStack>
                <Button
                  size="sm"
                  variant={
                    detailBooking.status === 'confirmed' ? 'ghost' : 'primary'
                  }
                  label={
                    detailBooking.status === 'confirmed'
                      ? 'Mark pending'
                      : 'Confirm'
                  }
                  onClick={() => onToggleDetailStatus(detailBooking)}
                />
              </HStack>
            </VStack>

            <Divider />

            <VStack gap={3} width="100%">
              {isMembershipCoveredBooking(detailBooking) ? (
                <Card padding={4} width="100%">
                  <HStack hAlign="between" vAlign="center" gap={3} width="100%">
                    <HStack gap={3} vAlign="center">
                      <CheckCircle2 size={18} />
                      <VStack gap={0.5}>
                        <HStack gap={2} vAlign="center">
                          <Text type="body" weight="semibold">
                            Covered by membership
                          </Text>
                          <Badge variant="info" label="Membership" />
                        </HStack>
                        <Text type="supporting" color="secondary">
                          {detailBooking.membership_hours_used ?? 0} hr(s)
                          deducted from membership balance
                        </Text>
                      </VStack>
                    </HStack>
                  </HStack>
                </Card>
              ) : (
                <Card
                  padding={4}
                  width="100%"
                  className={
                    detailBooking.payment_status === 'paid'
                      ? 'fc-payment-box-paid'
                      : detailBooking.payment_status === 'advance_paid'
                        ? 'fc-payment-box-advance'
                        : 'fc-payment-box-due'
                  }
                >
                  <HStack hAlign="between" vAlign="center" gap={3} width="100%">
                    <HStack gap={3} vAlign="center">
                      <VStack
                        className={
                          detailBooking.payment_status === 'paid'
                            ? 'fc-payment-paid'
                            : detailBooking.payment_status === 'advance_paid'
                              ? 'fc-payment-advance'
                              : 'fc-payment-unpaid'
                        }
                      >
                        {detailBooking.payment_status === 'paid' ? (
                          <CheckCircle2 size={18} />
                        ) : (
                          <AlertCircle size={18} />
                        )}
                      </VStack>
                      <VStack gap={0.5}>
                        <HStack gap={2} vAlign="center">
                          <Text type="body" weight="semibold">
                            {detailBooking.payment_status === 'paid'
                              ? `Paid · NPR ${detailBooking.amount_total.toLocaleString()}`
                              : `Due · NPR ${Math.max(0, detailBooking.amount_total - detailBooking.amount_paid).toLocaleString()}`}
                          </Text>
                          <Badge
                            variant={
                              detailBooking.payment_status === 'paid'
                                ? 'success'
                                : detailBooking.payment_status === 'advance_paid'
                                  ? 'warning'
                                  : 'error'
                            }
                            label={
                              detailBooking.payment_status === 'paid'
                                ? 'Paid'
                                : detailBooking.payment_status === 'advance_paid'
                                  ? 'Partial'
                                  : 'Unpaid'
                            }
                          />
                        </HStack>
                        <Text type="supporting" color="secondary">
                          {detailBooking.payment_status === 'paid'
                            ? `${formatPaymentMethod(detailBooking.payment_method)}, nothing left to collect`
                            : detailBooking.payment_status === 'advance_paid'
                              ? `NPR ${detailBooking.amount_paid.toLocaleString()} paid via ${formatPaymentMethod(detailBooking.payment_method)}`
                              : 'Nothing paid yet'}
                          {detailBooking.payment_reference
                            ? ` · Ref: ${detailBooking.payment_reference}`
                            : ''}
                        </Text>
                      </VStack>
                    </HStack>
                    <Button
                      size="sm"
                      variant="secondary"
                      label={
                        detailBooking.payment_status === 'paid'
                          ? 'Edit'
                          : 'Record payment'
                      }
                      onClick={() => onEditDetailPayment(detailBooking)}
                    />
                  </HStack>
                </Card>
              )}

              <HStack hAlign="between" vAlign="center" gap={2} width="100%">
                <HStack gap={2} vAlign="center">
                  <Bell size={15} />
                  <Text type="supporting" color="secondary">
                    {detailBooking.pregame_reminder_sent_at
                      ? 'Pre-game reminder sent'
                      : detailBooking.confirmed_reminder_sent_at
                        ? 'Confirmation logged'
                        : 'No reminder sent yet'}
                  </Text>
                </HStack>
                <Button
                  size="sm"
                  variant="secondary"
                  label={
                    detailBooking.pregame_reminder_sent_at ||
                    detailBooking.confirmed_reminder_sent_at
                      ? 'Send again'
                      : 'Send reminder'
                  }
                  onClick={() => onSendDetailReminder(detailBooking)}
                />
              </HStack>

              {detailBooking.payment_remark && (
                <Text type="supporting" color="secondary">
                  Note: {detailBooking.payment_remark}
                </Text>
              )}
            </VStack>

            <Divider />

            <HStack hAlign="start" width="100%">
              <Button
                size="sm"
                variant="destructive"
                label="Cancel booking"
                onClick={() => onDeleteFromDetail(detailBooking)}
              />
            </HStack>
          </VStack>
        )}
      </Dialog>
    </>
  );
});
