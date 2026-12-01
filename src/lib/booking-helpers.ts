import {
  formatPaymentMethod,
  PAYMENT_METHOD_OPTIONS,
  PAYMENT_REFERENCE_MAX_LENGTH,
  PAYMENT_REFERENCE_MIN_LENGTH,
  validatePaymentReference,
  type PaymentMethod,
} from './payment-constraints';

export type BookingStatus = 'confirmed' | 'pending' | 'cancelled';
export type PaymentStatus = 'paid' | 'unpaid' | 'advance_paid';
export {
  formatPaymentMethod,
  PAYMENT_METHOD_OPTIONS,
  PAYMENT_REFERENCE_MAX_LENGTH,
  PAYMENT_REFERENCE_MIN_LENGTH,
  validatePaymentReference,
  type PaymentMethod,
};

export const HOURLY_RATE_NPR = 1500;
export const START_HOUR = 6;
export const END_HOUR = 22;

export interface PricingConfig {
  hourlyRate: number;
  peakHourlyRate: number;
  peakStartHour: number;
  peakEndHour: number;
  courtRates: Record<string, number | null>;
}

export interface BlockedSlotRecord {
  id: number;
  court_name: string;
  block_date: string;
  start_hour: number;
  end_hour: number;
  reason: string;
  created_by?: string;
}

export interface CustomerSummary {
  phone: string;
  name: string;
  total_bookings: number;
  confirmed_bookings: number;
  total_spent: number;
  last_booking_date: string | null;
  no_show_count: number;
  private_note: string;
}

export interface BookingRecord {
  id: number;
  court_name: string;
  customer_name: string;
  customer_phone: string;
  booking_date: string;
  start_hour: number;
  end_hour: number;
  status: BookingStatus;
  payment_status: PaymentStatus;
  payment_method: PaymentMethod;
  amount_total: number;
  amount_paid: number;
  payment_reference?: string | null;
  payment_remark?: string | null;
  series_id?: string | null;
  confirmed_reminder_sent_at?: string | null;
  pregame_reminder_sent_at?: string | null;
  deleted_at?: string | null;
  deleted_by?: string | null;
  membership_id?: number | null;
  membership_hours_used?: number;
}

export function calculateBookingPrice(params: {
  courtName: string;
  startHour: number;
  endHour: number;
  pricing: PricingConfig;
}): number {
  const { courtName, startHour, endHour, pricing } = params;
  const courtOverride = pricing.courtRates[courtName];
  let total = 0;

  for (let h = startHour; h < endHour; h++) {
    if (typeof courtOverride === 'number' && courtOverride > 0) {
      total += courtOverride;
    } else if (h >= pricing.peakStartHour && h < pricing.peakEndHour) {
      total += pricing.peakHourlyRate;
    } else {
      total += pricing.hourlyRate;
    }
  }

  return total;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, (m ?? 1) - 1, (d ?? 1) + days));
  return date.toISOString().slice(0, 10);
}

export function formatHour(hour: number) {
  const period = hour >= 12 ? 'PM' : 'AM';
  const value = hour % 12 === 0 ? 12 : hour % 12;
  return { value, period };
}

export function formatHourRange(start: number, end: number): string {
  const a = formatHour(start);
  const b = formatHour(end);
  return a.period === b.period
    ? `${a.value}–${b.value} ${b.period}`
    : `${a.value} ${a.period}–${b.value} ${b.period}`;
}

export function normalizePhoneForWhatsApp(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 && digits.startsWith('9')) {
    return `977${digits}`;
  }
  return digits;
}

export function buildWhatsAppReminderUrl(
  booking: Pick<
    BookingRecord,
    | 'customer_name'
    | 'customer_phone'
    | 'court_name'
    | 'booking_date'
    | 'start_hour'
    | 'end_hour'
  >,
  kind: 'confirmed' | 'pregame',
): string {
  const waPhone = normalizePhoneForWhatsApp(booking.customer_phone);
  const timeText = formatHourRange(booking.start_hour, booking.end_hour);
  const message =
    kind === 'confirmed'
      ? `Hi ${booking.customer_name}, your futsal booking for ${booking.court_name} on ${booking.booking_date} (${timeText}) is confirmed! See you on the pitch.`
      : `Reminder: Hi ${booking.customer_name}, your futsal game on ${booking.court_name} is today (${booking.booking_date}) at ${timeText}. Please arrive 10 mins early.`;

  return `https://wa.me/${waPhone}?text=${encodeURIComponent(message)}`;
}

/** Return true if a booking is covered by membership hours rather than money payment. */
export function isMembershipCoveredBooking(booking: {
  membership_id?: number | null;
  membership_hours_used?: number | null;
}): boolean {
  return (
    booking.membership_id != null || (booking.membership_hours_used ?? 0) > 0
  );
}

/** Return the current date (YYYY-MM-DD) and hour (0-23) in Asia/Kathmandu. */
export function getKathmanduNow(): { todayIso: string; currentHour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const byType = new Map(parts.map((p) => [p.type, p.value]));
  const y = byType.get('year') ?? '1970';
  const m = byType.get('month') ?? '01';
  const d = byType.get('day') ?? '01';
  const h = Number(byType.get('hour') ?? '0');
  return {
    todayIso: `${y}-${m}-${d}`,
    currentHour: Number.isFinite(h) ? h : 0,
  };
}
