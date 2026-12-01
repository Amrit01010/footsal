import { createServerFn } from '@tanstack/react-start';
import {
  END_HOUR,
  HOURLY_RATE_NPR,
  START_HOUR,
  calculateBookingPrice,
  getKathmanduNow,
  validatePaymentReference,
  type BlockedSlotRecord,
  type BookingRecord,
  type PaymentMethod,
  type PricingConfig,
} from './booking-helpers';
import { getOrSetCache, invalidateCache } from './cache';
import { sql } from './db';

export interface PublicSlotBooking {
  court_name: string;
  start_hour: number;
  end_hour: number;
  reason?: string;
}

async function fetchPublicPricing(): Promise<{
  courts: string[];
  pricing: PricingConfig;
}> {
  return getOrSetCache('pricing:public', 60_000, async () => {
    const [courtRows, settingsRows] = await Promise.all([
      sql`
        SELECT name, hourly_rate
        FROM court
        WHERE is_active = true
        ORDER BY position ASC
      ` as Promise<{ name: string; hourly_rate: number | null }[]>,
      sql`
        SELECT hourly_rate, peak_hourly_rate, peak_start_hour, peak_end_hour
        FROM club_settings
        WHERE id = 1
      ` as Promise<
        {
          hourly_rate?: number;
          peak_hourly_rate?: number;
          peak_start_hour?: number;
          peak_end_hour?: number;
        }[]
      >,
    ]);

    const s = settingsRows[0];
    const courtRates: Record<string, number | null> = {};
    for (const c of courtRows) {
      courtRates[c.name] = c.hourly_rate;
    }

    return {
      courts: courtRows.map((c) => c.name),
      pricing: {
        hourlyRate: s?.hourly_rate ?? HOURLY_RATE_NPR,
        peakHourlyRate: s?.peak_hourly_rate ?? 2000,
        peakStartHour: s?.peak_start_hour ?? 17,
        peakEndHour: s?.peak_end_hour ?? 21,
        courtRates,
      },
    };
  });
}

export const getPublicAvailability = createServerFn({ method: 'GET' })
  .validator((date: string) => date)
  .handler(async ({ data: date }) =>
    getOrSetCache(`public:avail:${date}`, 15_000, async () => {
      const [
        { courts, pricing },
        takenRows,
        blockedRows,
        upcomingBookings,
        upcomingBlocked,
      ] = await Promise.all([
        fetchPublicPricing(),
        sql`
          SELECT court_name, start_hour, end_hour
          FROM booking
          WHERE booking_date = ${date}::date
            AND deleted_at IS NULL
            AND status != 'cancelled'
          ORDER BY start_hour ASC
        ` as Promise<PublicSlotBooking[]>,
        sql`
          SELECT id, court_name, block_date::text AS block_date, start_hour, end_hour, reason
          FROM blocked_slot
          WHERE block_date = ${date}::date
          ORDER BY start_hour ASC
        ` as Promise<BlockedSlotRecord[]>,
        sql`
          SELECT court_name, booking_date::text AS d, start_hour, end_hour
          FROM booking
          WHERE booking_date >= CURRENT_DATE
            AND deleted_at IS NULL
            AND status != 'cancelled'
        ` as Promise<
          { court_name: string; d: string; start_hour: number; end_hour: number }[]
        >,
        sql`
          SELECT court_name, block_date::text AS d, start_hour, end_hour
          FROM blocked_slot
          WHERE block_date >= CURRENT_DATE
        ` as Promise<
          { court_name: string; d: string; start_hour: number; end_hour: number }[]
        >,
      ]);

    const totalDayHours = END_HOUR - START_HOUR;
    const hoursByCourtDate = new Map<string, Set<number>>();
    const markRange = (court: string, d: string, start: number, end: number) => {
      const key = `${court}::${d}`;
      let set = hoursByCourtDate.get(key);
      if (!set) {
        set = new Set<number>();
        hoursByCourtDate.set(key, set);
      }
      for (let h = Math.max(START_HOUR, start); h < Math.min(END_HOUR, end); h++) {
        set.add(h);
      }
    };

    for (const row of upcomingBookings) {
      markRange(row.court_name, row.d, row.start_hour, row.end_hour);
    }
    for (const row of upcomingBlocked) {
      markRange(row.court_name, row.d, row.start_hour, row.end_hour);
    }

    const fullyBookedDatesByCourt: Record<string, string[]> = {};
    for (const court of courts) {
      fullyBookedDatesByCourt[court] = [];
    }
    for (const [key, hours] of hoursByCourtDate.entries()) {
      if (hours.size >= totalDayHours) {
        const [court, d] = key.split('::');
        if (fullyBookedDatesByCourt[court]) {
          fullyBookedDatesByCourt[court].push(d);
        }
      }
    }

      return {
        date,
        hourlyRate: pricing.hourlyRate,
        pricing,
        courts,
        takenSlots: takenRows,
        blockedSlots: blockedRows,
        fullyBookedDatesByCourt,
      };
    }),
  );

export const createPublicBooking = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      court_name: string;
      customer_name: string;
      customer_phone: string;
      booking_date: string;
      start_hour: number;
      end_hour: number;
      payment_method: PaymentMethod;
      payment_reference?: string;
    }) => input,
  )
  .handler(async ({ data }) => {
    const name = data.customer_name.trim();
    const phone = data.customer_phone.trim();
    if (!name || !phone) {
      throw new Error('Name and phone number are required.');
    }
    const refErr = validatePaymentReference(
      data.payment_method,
      data.payment_reference,
    );
    if (refErr) {
      throw new Error(refErr);
    }
    const trimmedReference =
      data.payment_method === 'cash'
        ? null
        : (data.payment_reference ?? '').trim() || null;
    const { todayIso, currentHour } = getKathmanduNow();
    if (data.booking_date < todayIso) {
      throw new Error('Cannot book a past date.');
    }
    if (data.booking_date === todayIso && data.start_hour <= currentHour) {
      throw new Error('Cannot book a past time slot.');
    }
    if (data.end_hour <= data.start_hour) {
      throw new Error('Invalid booking duration.');
    }

    const conflict = await sql`
      SELECT id
      FROM booking
      WHERE court_name = ${data.court_name}
        AND booking_date = ${data.booking_date}::date
        AND deleted_at IS NULL
        AND status != 'cancelled'
        AND start_hour < ${data.end_hour}
        AND end_hour > ${data.start_hour}
      LIMIT 1
    `;
    if (conflict.length > 0) {
      throw new Error('This time slot is already taken. Please pick another.');
    }

    const blocked = (await sql`
      SELECT reason
      FROM blocked_slot
      WHERE court_name = ${data.court_name}
        AND block_date = ${data.booking_date}::date
        AND start_hour < ${data.end_hour}
        AND end_hour > ${data.start_hour}
      LIMIT 1
    `) as { reason: string }[];
    if (blocked.length > 0) {
      throw new Error(
        `This court is closed during that time (${blocked[0].reason}).`,
      );
    }

    const { pricing } = await fetchPublicPricing();
    const amountTotal = calculateBookingPrice({
      courtName: data.court_name,
      startHour: data.start_hour,
      endHour: data.end_hour,
      pricing,
    });

    const rows = await sql`
      INSERT INTO booking (
        court_name,
        customer_name,
        customer_phone,
        booking_date,
        start_hour,
        end_hour,
        status,
        payment_status,
        payment_method,
        payment_reference,
        amount_total,
        amount_paid
      )
      VALUES (
        ${data.court_name},
        ${name},
        ${phone},
        ${data.booking_date}::date,
        ${data.start_hour},
        ${data.end_hour},
        'pending',
        'unpaid',
        ${data.payment_method},
        ${trimmedReference},
        ${amountTotal},
        0
      )
      RETURNING
        id,
        court_name,
        customer_name,
        customer_phone,
        booking_date::text AS booking_date,
        start_hour,
        end_hour,
        status,
        payment_status,
        payment_method,
        payment_reference,
        amount_total,
        amount_paid
    `;

    invalidateCache('public:avail:');
    return rows[0] as BookingRecord;
  });
