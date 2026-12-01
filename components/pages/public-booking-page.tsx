'use client';

import { useCallback, useMemo, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { Card } from '@astryxdesign/core/Card';
import { Center } from '@astryxdesign/core/Center';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import {
  END_HOUR,
  PAYMENT_METHOD_OPTIONS,
  START_HOUR,
  calculateBookingPrice,
  formatHour,
  formatHourRange,
  getKathmanduNow,
  validatePaymentReference,
  type BlockedSlotRecord,
  type BookingRecord,
  type PaymentMethod,
  type PricingConfig,
} from '../../src/lib/booking-helpers';
import {
  createPublicBooking,
  getPublicAvailability,
  type PublicSlotBooking,
} from '../../src/lib/public-booking-server';

const HOURS = Array.from(
  { length: END_HOUR - START_HOUR },
  (_, index) => START_HOUR + index,
);

function toLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface PublicBookingPageProps {
  initialDate: string;
  initialPricing: PricingConfig;
  initialCourts: string[];
  initialTakenSlots: PublicSlotBooking[];
  initialBlockedSlots: BlockedSlotRecord[];
  initialFullyBookedDatesByCourt?: Record<string, string[]>;
  initialStartHour?: string;
}

export function PublicBookingPage({
  initialDate,
  initialPricing,
  initialCourts,
  initialTakenSlots,
  initialBlockedSlots,
  initialFullyBookedDatesByCourt,
  initialStartHour,
}: PublicBookingPageProps) {
  const showToast = useToast();

  const initialCourt = initialCourts[0] ?? 'Court 1';
  const parsedInitialHour = Number(initialStartHour);
  const preferredInitialHour =
    Number.isInteger(parsedInitialHour) &&
    parsedInitialHour >= START_HOUR &&
    parsedInitialHour < END_HOUR
      ? parsedInitialHour
      : 17;
  const isInitialHourAvailable = (hour: number) => {
    const { todayIso, currentHour } = getKathmanduNow();
    if (initialDate < todayIso || (initialDate === todayIso && hour <= currentHour)) {
      return false;
    }
    const blocked = initialBlockedSlots.some(
      (b) => b.court_name === initialCourt && hour >= b.start_hour && hour < b.end_hour,
    );
    const taken = initialTakenSlots.some(
      (s) => s.court_name === initialCourt && hour >= s.start_hour && hour < s.end_hour,
    );
    return !blocked && !taken;
  };
  const resolvedInitialHour = isInitialHourAvailable(preferredInitialHour)
    ? preferredInitialHour
    : (HOURS.find(isInitialHourAvailable) ?? preferredInitialHour);
  const defaultStartHour = String(resolvedInitialHour);
  const defaultEndHour = String(Math.min(END_HOUR, resolvedInitialHour + 1));

  const [bookingDate, setBookingDate] = useState(initialDate);
  const [pricing, setPricing] = useState<PricingConfig>(initialPricing);
  const [courts, setCourts] = useState<string[]>(initialCourts);
  const [takenSlots, setTakenSlots] =
    useState<PublicSlotBooking[]>(initialTakenSlots);
  const [blockedSlots, setBlockedSlots] =
    useState<BlockedSlotRecord[]>(initialBlockedSlots);
  const [fullyBookedByCourt, setFullyBookedByCourt] = useState<
    Record<string, string[]>
  >(initialFullyBookedDatesByCourt ?? {});
  const [courtName, setCourtName] = useState(initialCourts[0] ?? 'Court 1');
  const [startHour, setStartHour] = useState(defaultStartHour);
  const [endHour, setEndHour] = useState(defaultEndHour);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paymentReference, setPaymentReference] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<BookingRecord | null>(null);

  const getSlotStatus = useCallback(
    (
      court: string,
      hour: number,
      slots: PublicSlotBooking[] = takenSlots,
      blocks: BlockedSlotRecord[] = blockedSlots,
      date: string = bookingDate,
    ) => {
      const { todayIso, currentHour } = getKathmanduNow();
      if (date < todayIso || (date === todayIso && hour <= currentHour)) {
        return { taken: true, label: 'Past' };
      }

      const blocked = blocks.find(
        (b) => b.court_name === court && hour >= b.start_hour && hour < b.end_hour,
      );
      if (blocked) return { taken: true, label: `Blocked: ${blocked.reason}` };

      const taken = slots.some(
        (s) => s.court_name === court && hour >= s.start_hour && hour < s.end_hour,
      );
      if (taken) return { taken: true, label: 'Booked' };

      return { taken: false, label: '' };
    },
    [takenSlots, blockedSlots, bookingDate],
  );

  const doesRangeConflict = useCallback(
    (court: string, start: number, len: number) => {
      const end = start + len;
      if (end > END_HOUR || len <= 0) return true;
      for (let h = start; h < end; h++) {
        if (getSlotStatus(court, h).taken) return true;
      }
      return false;
    },
    [getSlotStatus],
  );

  const fullyBookedDatesSet = useMemo(
    () => new Set(fullyBookedByCourt[courtName] ?? []),
    [fullyBookedByCourt, courtName],
  );

  const isDateFullyBooked = useMemo(
    () =>
      fullyBookedDatesSet.has(bookingDate) ||
      HOURS.every((h) => getSlotStatus(courtName, h).taken),
    [fullyBookedDatesSet, bookingDate, courtName, getSlotStatus],
  );

  const syncValidHours = useCallback(
    (
      court: string,
      preferredStart: number,
      slots: PublicSlotBooking[],
      blocks: BlockedSlotRecord[],
      date: string = bookingDate,
    ) => {
      const isPreferredOpen = !getSlotStatus(
        court,
        preferredStart,
        slots,
        blocks,
        date,
      ).taken;
      const nextStart = isPreferredOpen
        ? preferredStart
        : HOURS.find(
            (h) => !getSlotStatus(court, h, slots, blocks, date).taken,
          );
      if (nextStart !== undefined) {
        setStartHour(String(nextStart));
        setEndHour(String(Math.min(END_HOUR, nextStart + 1)));
      }
    },
    [getSlotStatus, bookingDate],
  );

  const handleDateChange = async (nextDate: string) => {
    setBookingDate(nextDate);
    setFormError(null);
    try {
      const res = await getPublicAvailability({ data: nextDate });
      setPricing(res.pricing);
      setCourts(res.courts);
      setTakenSlots(res.takenSlots);
      setBlockedSlots(res.blockedSlots);
      if (res.fullyBookedDatesByCourt) {
        setFullyBookedByCourt(res.fullyBookedDatesByCourt);
      }
      syncValidHours(
        courtName,
        Number(startHour),
        res.takenSlots,
        res.blockedSlots,
        nextDate,
      );
    } catch {
      showToast({
        body: 'Could not refresh availability for that date.',
        type: 'error',
        uniqueID: 'public-avail-error',
      });
    }
  };

  const handleCourtChange = (nextCourt: string) => {
    setCourtName(nextCourt);
    setFormError(null);
    syncValidHours(nextCourt, Number(startHour), takenSlots, blockedSlots);
  };

  const handleStartHourChange = (nextStartStr: string) => {
    setStartHour(nextStartStr);
    setFormError(null);
    const nextStart = Number(nextStartStr);
    const currentEnd = Number(endHour);
    if (
      currentEnd <= nextStart ||
      doesRangeConflict(courtName, nextStart, currentEnd - nextStart)
    ) {
      setEndHour(String(Math.min(END_HOUR, nextStart + 1)));
    }
  };

  const startHourOptions = useMemo(
    () =>
      HOURS.map((h) => {
        const slot = getSlotStatus(courtName, h);
        const f = formatHour(h);
        return {
          value: String(h),
          label: slot.taken
            ? `${f.value}:00 ${f.period} (${slot.label})`
            : `${f.value}:00 ${f.period}`,
          disabled: slot.taken,
        };
      }),
    [courtName, getSlotStatus],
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

  const totalCost = calculateBookingPrice({
    courtName,
    startHour: Number(startHour),
    endHour: Number(endHour),
    pricing,
  });

  const handleSubmit = async () => {
    setSubmitAttempted(true);
    setFormError(null);
    const start = Number(startHour);
    const end = Number(endHour);
    const len = end - start;
    if (isDateFullyBooked) {
      setFormError('This date is fully booked. Please select another date.');
      return;
    }
    if (!customerName.trim() || !customerPhone.trim()) {
      setFormError('Please enter your name and phone number.');
      showToast({
        body: 'Please enter your name and phone number.',
        type: 'error',
        uniqueID: 'public-validation',
      });
      return;
    }
    const refError = validatePaymentReference(paymentMethod, paymentReference);
    if (refError) {
      setFormError(refError);
      showToast({
        body: refError,
        type: 'error',
        uniqueID: 'public-ref-validation',
      });
      return;
    }
    if (len <= 0 || doesRangeConflict(courtName, start, len)) {
      setFormError('That slot is unavailable. Please pick another time.');
      showToast({
        body: 'That slot is unavailable. Please pick another time.',
        type: 'error',
        uniqueID: 'public-conflict',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await createPublicBooking({
        data: {
          court_name: courtName,
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim(),
          booking_date: bookingDate,
          start_hour: start,
          end_hour: end,
          payment_method: paymentMethod,
          payment_reference:
            paymentMethod === 'cash' ? undefined : paymentReference.trim(),
        },
      });
      setSubmitted(created);
      const nextTaken = [
        ...takenSlots,
        {
          court_name: created.court_name,
          start_hour: created.start_hour,
          end_hour: created.end_hour,
        },
      ];
      setTakenSlots(nextTaken);
      if (HOURS.every((h) => getSlotStatus(created.court_name, h, nextTaken, blockedSlots).taken)) {
        setFullyBookedByCourt((prev) => ({
          ...prev,
          [created.court_name]: Array.from(
            new Set([...(prev[created.court_name] ?? []), created.booking_date]),
          ),
        }));
      }
    } catch (err) {
      showToast({
        body:
          err instanceof Error ? err.message : 'Could not submit booking.',
        type: 'error',
        uniqueID: 'public-submit-error',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <Center role="main" axis="both" minHeight="100dvh" padding={6}>
        <VStack gap={4} width="100%" maxWidth={480}>
          <Card padding={8} width="100%" elevation="low">
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="center">
                <Heading level={2}>Booking Requested</Heading>
                <Badge variant="warning" label="Pending confirmation" />
              </HStack>

              <Text type="body" color="secondary">
                Thanks, {submitted.customer_name}! Your request has been sent to
                the futsal club and will be confirmed shortly.
              </Text>

              <VStack gap={1}>
                <Text type="body" weight="semibold">
                  {submitted.court_name} · {submitted.booking_date}
                </Text>
                <Text type="body" color="secondary">
                  {formatHourRange(submitted.start_hour, submitted.end_hour)} ·
                  NPR {submitted.amount_total}
                </Text>
              </VStack>

              <HStack gap={2}>
                <Button
                  label="Book another slot"
                  variant="primary"
                  onClick={() => {
                    setSubmitted(null);
                    setCustomerName('');
                    setCustomerPhone('');
                  }}
                />
                <Button label="Back to home" href="/" variant="secondary" />
              </HStack>
            </VStack>
          </Card>
        </VStack>
      </Center>
    );
  }

  return (
    <Center role="main" axis="both" minHeight="100dvh" padding={6}>
      <VStack gap={4} width="100%" maxWidth={480}>
        <HStack width="100%" hAlign="between" vAlign="center">
          <Link href="/" weight="bold" size="lg">
            FC
          </Link>
          <Button label="Log in" href="/login" variant="secondary" size="sm" />
        </HStack>

        <Card padding={8} width="100%" elevation="low">
          <VStack gap={4}>
            <VStack gap={1}>
              <Heading level={2} accessibilityLevel={1}>
                Book a Futsal Court
              </Heading>
              <Text type="body" color="secondary" size="sm">
                {bookingDate} · NPR {totalCost}
              </Text>
            </VStack>

            <DateInput
              label="Booking date"
              value={bookingDate as ISODateString}
              min={initialDate as ISODateString}
              dateConstraints={[
                (date: Date) => !fullyBookedDatesSet.has(toLocalIsoDate(date)),
              ]}
              onChange={(next) => {
                if (next) handleDateChange(next);
              }}
              presentation="popover"
              status={
                isDateFullyBooked
                  ? {
                      type: 'error',
                      message:
                        'All slots are booked on this date. Please pick another date.',
                    }
                  : undefined
              }
              width="100%"
            />

            <Selector
              label="Court"
              value={courtName}
              onChange={(val) => {
                if (val) handleCourtChange(val);
              }}
              options={courts.map((c) => ({ value: c, label: c }))}
              width="100%"
            />

            <Grid columns={{ minWidth: 180, max: 2 }} gap={3} width="100%">
              <Selector
                label="Start time"
                value={startHour}
                onChange={(val) => {
                  if (val) handleStartHourChange(val);
                }}
                options={startHourOptions}
                isDisabled={isDateFullyBooked}
                width="100%"
              />
              <Selector
                label="End time"
                value={endHour}
                onChange={(val) => {
                  if (val) {
                    setEndHour(val);
                    setFormError(null);
                  }
                }}
                options={endHourOptions}
                isDisabled={isDateFullyBooked}
                width="100%"
              />
            </Grid>

            <Grid columns={{ minWidth: 180, max: 2 }} gap={3} width="100%">
              <TextInput
                label="Your name"
                placeholder="Ram Thapa"
                value={customerName}
                onChange={(val) => {
                  setCustomerName(val);
                  if (formError) setFormError(null);
                }}
                isRequired
                status={
                  submitAttempted && !customerName.trim()
                    ? { type: 'error', message: 'Please enter your name.' }
                    : undefined
                }
                width="100%"
              />
              <TextInput
                label="Phone / WhatsApp"
                type="tel"
                placeholder="98XXXXXXXX"
                value={customerPhone}
                onChange={(val) => {
                  setCustomerPhone(val);
                  if (formError) setFormError(null);
                }}
                isRequired
                status={
                  submitAttempted && !customerPhone.trim()
                    ? { type: 'error', message: 'Please enter your phone number.' }
                    : undefined
                }
                width="100%"
              />
            </Grid>

            <Selector
              label="Preferred payment method"
              value={paymentMethod}
              onChange={(val) => {
                if (val === 'cash' || val === 'fonepay' || val === 'bank') {
                  setPaymentMethod(val);
                  if (val === 'cash') setPaymentReference('');
                  if (formError) setFormError(null);
                }
              }}
              options={PAYMENT_METHOD_OPTIONS.map((opt) => ({
                value: opt.value,
                label: opt.value === 'cash' ? 'Cash at venue' : opt.label,
              }))}
              width="100%"
            />

            {paymentMethod !== 'cash' && (
              <TextInput
                label="Reference number"
                description="5–10 characters"
                placeholder="e.g. FP123456"
                value={paymentReference}
                maxLength={10}
                onChange={(val) => {
                  setPaymentReference(val);
                  if (formError) setFormError(null);
                }}
                isRequired
                status={
                  submitAttempted &&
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

            <HStack hAlign="between" vAlign="center">
              <Text type="supporting" color="secondary">
                Estimated total
              </Text>
              <Text type="body" weight="bold">
                NPR {totalCost}
              </Text>
            </HStack>

            {formError && (
              <Banner status="error" container="card" title={formError} />
            )}

            <Button
              label="Request booking"
              variant="primary"
              size="lg"
              isDisabled={isDateFullyBooked}
              isLoading={isSubmitting}
              onClick={handleSubmit}
            />
          </VStack>
        </Card>
      </VStack>
    </Center>
  );
}
