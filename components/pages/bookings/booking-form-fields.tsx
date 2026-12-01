'use client';

import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import {
  type ISODateString,
  useCalendarDays,
  useCalendarNavigation,
} from '@astryxdesign/core/Calendar';
import { DateInput } from '@astryxdesign/core/DateInput';
import {
  DateRangeInput,
  type DateRange,
} from '@astryxdesign/core/DateRangeInput';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack } from '@astryxdesign/core/HStack';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Popover } from '@astryxdesign/core/Popover';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import { VStack } from '@astryxdesign/core/VStack';
import type {
  BookingStatus,
  CustomerQuickMatch,
  MembershipRecord,
  PaymentMethod,
  PaymentStatus,
} from '../../../src/lib/admin-server';
import {
  PAYMENT_METHOD_OPTIONS,
  validatePaymentReference,
} from '../../../src/lib/booking-helpers';
import { getUsableMembershipHours } from '../../../src/lib/membership-helpers';

export interface SelectOptionItem {
  value: string;
  label: string;
  disabled?: boolean;
}

export function getLocalTodayIso(): ISODateString {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}` as ISODateString;
}

export function expandIsoRange(start: string, end: string): string[] {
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

function MultiDateCalendar({
  initialDate,
  selectedDates,
  onToggleDate,
}: {
  initialDate: string;
  selectedDates: string[];
  onToggleDate: (date: string) => void;
}) {
  const todayIso = getLocalTodayIso();
  const { monthYearLabel, visibleCalendarMonths, navigateMonth } =
    useCalendarNavigation({
      initialValue: (selectedDates[0] || initialDate) as ISODateString,
    });
  const { days, dayNames } = useCalendarDays({
    ...visibleCalendarMonths[0],
  });

  return (
    <VStack gap={2} width="100%">
      <HStack hAlign="between" vAlign="center" width="100%">
        <Button
          size="sm"
          variant="ghost"
          isIconOnly
          icon={<ChevronLeft size={16} />}
          label="Previous month"
          onClick={() => navigateMonth(-1)}
        />
        <Text weight="semibold">{monthYearLabel}</Text>
        <Button
          size="sm"
          variant="ghost"
          isIconOnly
          icon={<ChevronRight size={16} />}
          label="Next month"
          onClick={() => navigateMonth(1)}
        />
      </HStack>

      <Grid columns={7} gap={1} width="100%">
        {dayNames.map((name) => (
          <HStack key={name} hAlign="center" vAlign="center" padding={1}>
            <Text type="supporting" color="secondary">
              {name}
            </Text>
          </HStack>
        ))}
        {days.map((day) => {
          const isSelected = selectedDates.includes(day.iso);
          const isPast = day.iso < todayIso;
          return (
            <Button
              key={day.iso}
              size="sm"
              variant={isSelected ? 'primary' : 'ghost'}
              isDisabled={isPast}
              label={String(day.dayNumber)}
              onClick={() => onToggleDate(day.iso)}
            />
          );
        })}
      </Grid>
    </VStack>
  );
}

export interface BookingCreateFormFieldsProps {
  courts: string[];
  formatDisplayDate: (iso: string) => string;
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
  createSubmitted: boolean;
  createError: string | null;
  matchedMembership: MembershipRecord | null;
  useMembershipHours: boolean;
  onUseMembershipHoursChange: (use: boolean) => void;
  totalMembershipHoursNeeded: number;
  customerMatches: CustomerQuickMatch[];
  customerSearchField: 'name' | 'phone' | null;
  onSelectCustomerMatch: (match: CustomerQuickMatch) => void;
}

function CustomerSuggestionsDropdown({
  matches,
  onSelect,
}: {
  matches: CustomerQuickMatch[];
  onSelect: (match: CustomerQuickMatch) => void;
}) {
  if (matches.length === 0) return null;
  return (
    <div
      role="listbox"
      style={{
        position: 'absolute',
        top: '100%',
        left: 0,
        right: 0,
        zIndex: 30,
        marginTop: 4,
        maxHeight: 195,
        overflowY: 'auto',
        backgroundColor: 'var(--fc-surface)',
        border: '1px solid var(--fc-border)',
        borderRadius: 8,
        boxShadow: 'var(--fc-shadow)',
        padding: 4,
      }}
    >
      {matches.map((match) => (
        <button
          key={`${match.phone}-${match.name}`}
          type="button"
          role="option"
          onMouseDown={(e) => {
            e.preventDefault();
            onSelect(match);
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            width: '100%',
            padding: '7px 10px',
            border: 'none',
            borderRadius: 6,
            background: 'transparent',
            cursor: 'pointer',
            textAlign: 'left',
            color: 'var(--fc-text)',
            fontSize: 13,
          }}
        >
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            <strong>{match.name}</strong> · {match.phone}
          </span>
          {match.has_active_membership &&
            match.membership_hours_remaining !== null && (
              <Badge
                label={`${match.membership_hours_remaining}h`}
                variant="info"
              />
            )}
        </button>
      ))}
    </div>
  );
}

export function BookingCreateFormFields({
  courts,
  formatDisplayDate,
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
  createSubmitted,
  createError,
  matchedMembership,
  useMembershipHours,
  onUseMembershipHoursChange,
  totalMembershipHoursNeeded,
  customerMatches,
  customerSearchField,
  onSelectCustomerMatch,
}: BookingCreateFormFieldsProps) {
  const [isRepeatCalendarOpen, setIsRepeatCalendarOpen] = useState(false);
  const todayIso = getLocalTodayIso();

  return (
    <VStack gap={3} width="100%">
      <Grid columns={{ minWidth: 180, max: 2 }} gap={3} width="100%">
        <div style={{ position: 'relative', width: '100%' }}>
          <TextInput
            label="Customer name"
            placeholder="Search or enter new name"
            value={customerName}
            onChange={onCustomerNameChange}
            isRequired
            status={
              createSubmitted && !customerName.trim()
                ? { type: 'error', message: 'Customer name is required.' }
                : undefined
            }
            width="100%"
          />
          {customerSearchField === 'name' && (
            <CustomerSuggestionsDropdown
              matches={customerMatches}
              onSelect={onSelectCustomerMatch}
            />
          )}
        </div>
        <div style={{ position: 'relative', width: '100%' }}>
          <TextInput
            label="Phone number"
            type="tel"
            placeholder="98XXXXXXXX"
            value={customerPhone}
            onChange={onCustomerPhoneChange}
            isRequired
            status={
              createSubmitted && !customerPhone.trim()
                ? { type: 'error', message: 'Phone number is required.' }
                : undefined
            }
            width="100%"
          />
          {customerSearchField === 'phone' && (
            <CustomerSuggestionsDropdown
              matches={customerMatches}
              onSelect={onSelectCustomerMatch}
            />
          )}
        </div>
      </Grid>

      {matchedMembership &&
        (() => {
          const usableHours = getUsableMembershipHours(matchedMembership);
          const isFullyUnpaid =
            matchedMembership.payment_status === 'unpaid' && usableHours === 0;
          const hasEnoughPaidHours = usableHours >= totalMembershipHoursNeeded;
          return (
            <VStack gap={2} width="100%">
              <Banner
                status={isFullyUnpaid ? 'warning' : 'info'}
                container="card"
                title={
                  isFullyUnpaid
                    ? `${matchedMembership.member_name} (${matchedMembership.plan_name}) — Unpaid: hours can't be used`
                    : `Active member: ${matchedMembership.member_name} (${matchedMembership.plan_name})`
                }
                description={
                  isFullyUnpaid
                    ? `Unpaid: hours can't be used · ${matchedMembership.hours_remaining} hrs pending payment`
                    : matchedMembership.unpaid_hours > 0
                      ? `${usableHours} paid hrs available (${matchedMembership.unpaid_hours} hrs unpaid) · Valid until ${matchedMembership.expiry_date}`
                      : `${usableHours} hrs remaining · Valid until ${matchedMembership.expiry_date}`
                }
              />
              <Switch
                label={`Use membership hours (${totalMembershipHoursNeeded} hr${totalMembershipHoursNeeded === 1 ? '' : 's'} for this booking)`}
                description={
                  isFullyUnpaid
                    ? "Unpaid: hours can't be used."
                    : !hasEnoughPaidHours
                      ? `Not enough paid hours left (needs ${totalMembershipHoursNeeded} hrs, ${usableHours} paid hrs available).`
                      : 'Hours are deducted when confirmed and returned if cancelled.'
                }
                value={useMembershipHours}
                isDisabled={!hasEnoughPaidHours}
                onChange={onUseMembershipHoursChange}
              />
            </VStack>
          );
        })()}

      <DateInput
        label="Booking date"
        value={bookingDate as ISODateString}
        min={todayIso}
        onChange={(next) => {
          if (next) onBookingDateChange(next);
        }}
        presentation="popover"
        width="100%"
      />

      <Grid columns={{ minWidth: 180, max: 2 }} gap={3} width="100%">
        <Selector
          label="Court"
          value={courtName}
          onChange={(value) => {
            if (value) onCourtNameChange(value);
          }}
          options={courts.map((c) => ({ value: c, label: c }))}
          width="100%"
        />
        <Selector
          label="Repeat"
          value={repeatWeeks}
          onChange={(value) => {
            if (value) onRepeatWeeksChange(value);
          }}
          options={[
            { value: '1', label: 'Does not repeat' },
            { value: 'range', label: 'Date range (From – To)' },
            { value: 'custom', label: 'Select multiple dates' },
          ]}
          width="100%"
        />
      </Grid>

      {repeatWeeks === 'range' && (
        <VStack gap={2} width="100%">
          <DateRangeInput
            label="From – To dates"
            description="Books the same time slot for each day in the range (up to 60 days)."
            value={dateRange}
            onChange={onDateRangeChange}
            min={todayIso}
            maxRangeSpan={60}
            numberOfMonths={1}
            width="100%"
          />
          {dateRange &&
            (() => {
              const allRangeDays = expandIsoRange(
                dateRange.start,
                dateRange.end,
              );
              const activeCount = allRangeDays.filter(
                (d) => !excludedRangeDates.includes(d),
              ).length;
              return (
                <VStack gap={1.5} width="100%">
                  <HStack hAlign="between" vAlign="center" width="100%">
                    <Text type="supporting" color="secondary">
                      Click × to exclude days in between
                    </Text>
                    <Badge
                      variant={activeCount > 0 ? 'success' : 'warning'}
                      label={`${activeCount} of ${allRangeDays.length} active`}
                    />
                  </HStack>
                  <VStack
                    isScrollable
                    width="100%"
                    className="fc-token-scroll"
                  >
                    <HStack gap={1.5} wrap="wrap" width="100%">
                      {allRangeDays.map((d) => {
                        const isExcluded = excludedRangeDates.includes(d);
                        if (isExcluded) {
                          return (
                            <Button
                              key={d}
                              size="sm"
                              variant="ghost"
                              label={`+ ${formatDisplayDate(d)}`}
                              onClick={() => onToggleExcludeRangeDate(d)}
                            />
                          );
                        }
                        return (
                          <Token
                            key={d}
                            size="sm"
                            color="green"
                            label={formatDisplayDate(d)}
                            onRemove={() => onToggleExcludeRangeDate(d)}
                          />
                        );
                      })}
                    </HStack>
                  </VStack>
                </VStack>
              );
            })()}
        </VStack>
      )}

      {repeatWeeks === 'custom' && (
        <VStack gap={2} width="100%">
          <HStack hAlign="between" vAlign="center" gap={2} width="100%">
            <Popover
              label="Select repeat dates"
              padding={3}
              width={320}
              isOpen={isRepeatCalendarOpen}
              onOpenChange={setIsRepeatCalendarOpen}
              content={
                <VStack gap={3} width="100%">
                  <MultiDateCalendar
                    initialDate={bookingDate}
                    selectedDates={customRepeatDates}
                    onToggleDate={onToggleCustomRepeatDate}
                  />
                  <HStack hAlign="between" vAlign="center" width="100%">
                    <Text type="supporting" color="secondary">
                      {customRepeatDates.length} date
                      {customRepeatDates.length === 1 ? '' : 's'} selected
                    </Text>
                    <Button
                      size="sm"
                      variant="primary"
                      label="Done"
                      onClick={() => setIsRepeatCalendarOpen(false)}
                    />
                  </HStack>
                </VStack>
              }
            >
              <Button
                variant="secondary"
                label={
                  customRepeatDates.length > 0
                    ? `Pick dates (${customRepeatDates.length} selected)`
                    : 'Pick repeat dates'
                }
                onClick={() => setIsRepeatCalendarOpen(true)}
                width="100%"
              />
            </Popover>
            <Badge
              variant={customRepeatDates.length > 0 ? 'success' : 'warning'}
              label={`${customRepeatDates.length} selected`}
            />
          </HStack>
          {customRepeatDates.length > 0 && (
            <VStack isScrollable width="100%" className="fc-token-scroll">
              <HStack gap={1.5} wrap="wrap" width="100%">
                {customRepeatDates.map((d) => (
                  <Token
                    key={d}
                    size="sm"
                    color="green"
                    label={formatDisplayDate(d)}
                    onRemove={() => onToggleCustomRepeatDate(d)}
                  />
                ))}
              </HStack>
            </VStack>
          )}
        </VStack>
      )}

      <Grid columns={{ minWidth: 180, max: 2 }} gap={3} width="100%">
        <Selector
          label="Start time"
          value={startHour}
          onChange={(value) => {
            if (value) onStartHourChange(value);
          }}
          options={startHourOptions}
          width="100%"
        />
        <Selector
          label="End time"
          value={endHour}
          onChange={(value) => {
            if (value) onEndHourChange(value);
          }}
          options={endHourOptions}
          width="100%"
        />
      </Grid>

      <Grid
        columns={{ minWidth: 180, max: useMembershipHours ? 1 : 2 }}
        gap={3}
        width="100%"
      >
        <Selector
          label="Booking status"
          value={status}
          onChange={(value) => {
            if (value === 'confirmed' || value === 'pending') {
              onStatusChange(value);
            }
          }}
          options={[
            { value: 'confirmed', label: 'Confirmed' },
            { value: 'pending', label: 'Pending' },
          ]}
          width="100%"
        />
        {!useMembershipHours && (
          <Selector
            label="Payment status"
            value={paymentStatus}
            onChange={(value) => {
              if (
                value === 'paid' ||
                value === 'unpaid' ||
                value === 'advance_paid'
              ) {
                onPaymentStatusChange(value);
              }
            }}
            options={[
              { value: 'unpaid', label: 'Unpaid' },
              { value: 'advance_paid', label: 'Advance paid' },
              { value: 'paid', label: 'Paid' },
            ]}
            width="100%"
          />
        )}
      </Grid>

      {!useMembershipHours && (
        <>
          <Grid columns={{ minWidth: 180, max: 2 }} gap={3} width="100%">
            <Selector
              label="Payment method"
              value={paymentMethod}
              onChange={(value) => {
                if (value === 'cash' || value === 'fonepay' || value === 'bank') {
                  onPaymentMethodChange(value);
                }
              }}
              options={PAYMENT_METHOD_OPTIONS}
              width="100%"
            />
            <NumberInput
              label="Total amount (NPR)"
              labelTooltip="Leave as standard rate or override for tournament / package pricing."
              description={
                isCustomTotal
                  ? `Standard rate: NPR ${calculatedTotalAmount}`
                  : undefined
              }
              value={modalTotalAmount}
              onChange={onTotalAmountChange}
              min={0}
              isIntegerOnly
              width="100%"
            />
          </Grid>

          {paymentMethod !== 'cash' && (
            <TextInput
              label="Reference number"
              description="5–10 characters (letters or numbers)"
              placeholder="e.g. FP123456"
              value={paymentReference}
              maxLength={10}
              onChange={onPaymentReferenceChange}
              isRequired
              status={
                createSubmitted &&
                validatePaymentReference(paymentMethod, paymentReference)
                  ? {
                      type: 'error',
                      message:
                        validatePaymentReference(
                          paymentMethod,
                          paymentReference,
                        ) ?? undefined,
                    }
                  : undefined
              }
              width="100%"
            />
          )}

          {paymentStatus === 'advance_paid' && (
            <NumberInput
              label="Advance paid (NPR)"
              value={advanceAmount}
              onChange={onAdvanceAmountChange}
              min={0}
              max={modalTotalAmount}
              isIntegerOnly
              width="100%"
            />
          )}
        </>
      )}

      {createError && (
        <Banner status="error" container="card" title={createError} />
      )}
    </VStack>
  );
}
