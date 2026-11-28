import { createServerFn } from '@tanstack/react-start';
import { getRequestHeaders } from '@tanstack/react-start/server';
import {
  HOURLY_RATE_NPR,
  addDaysToIsoDate,
  calculateBookingPrice,
  formatHourRange,
  validatePaymentReference,
  type BlockedSlotRecord,
  type BookingRecord,
  type BookingStatus,
  type CustomerSummary,
  type PaymentMethod,
  type PaymentStatus,
  type PricingConfig,
} from './booking-helpers';
import { getOrSetCache, invalidateCache } from './cache';
import { sql } from './db';
import { ensureServerEnv } from './env';

export type {
  BlockedSlotRecord,
  BookingRecord,
  BookingStatus,
  CustomerSummary,
  PaymentMethod,
  PaymentStatus,
  PricingConfig,
} from './booking-helpers';

export interface AdminUser {
  id: string;
  email: string;
  name: string | null;
  role?: string | null;
}

export interface AdminSessionResult {
  authenticated: boolean;
  user: AdminUser | null;
}

export interface CourtRecord {
  id: number;
  position: number;
  name: string;
  hourly_rate: number | null;
  is_active: boolean;
}

export interface AuditLogRecord {
  id: number;
  actor_email: string;
  action: string;
  target_type: string;
  target_id: string;
  details: string;
  created_at: string;
}

async function fetchServerSession(): Promise<AdminSessionResult> {
  ensureServerEnv();

  const authBaseUrl = process.env.NEON_AUTH_BASE_URL;
  if (!authBaseUrl) {
    return { authenticated: false, user: null };
  }

  const headers = getRequestHeaders();
  const cookie = headers.get('cookie') ?? '';
  const authorization = headers.get('authorization') ?? '';

  if (!cookie && !authorization) {
    return { authenticated: false, user: null };
  }

  const forwardHeaders: Record<string, string> = {};
  if (cookie) forwardHeaders.cookie = cookie;
  if (authorization) forwardHeaders.authorization = authorization;

  try {
    const res = await fetch(`${authBaseUrl}/get-session`, {
      headers: forwardHeaders,
    });
    if (!res.ok) {
      return { authenticated: false, user: null };
    }
    const data = (await res.json()) as {
      user?: AdminUser | null;
      session?: unknown;
    } | null;

    if (!data?.user || data.user.role !== 'admin') {
      return { authenticated: false, user: null };
    }

    return {
      authenticated: true,
      user: {
        id: data.user.id,
        email: data.user.email,
        name: data.user.name ?? null,
        role: data.user.role ?? null,
      },
    };
  } catch {
    return { authenticated: false, user: null };
  }
}

async function getPricingConfig(): Promise<{
  courts: CourtRecord[];
  pricing: PricingConfig;
}> {
  return getOrSetCache('pricing:admin', 60_000, async () => {
    const [courtRows, settingsRows] = await Promise.all([
      sql`
        SELECT id, position, name, hourly_rate, is_active
        FROM court
        WHERE is_active = true
        ORDER BY position ASC
      ` as Promise<CourtRecord[]>,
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
      courtRates[c.name] = c.hourly_rate ?? null;
    }

    return {
      courts: courtRows,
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

async function assertAdmin(): Promise<AdminUser> {
  const session = await fetchServerSession();
  if (!session.authenticated || !session.user) {
    throw new Error('Unauthorized');
  }
  return session.user;
}

async function recordAuditLog(
  actorEmail: string,
  action: string,
  targetType: string,
  targetId: string,
  details: string,
) {
  invalidateCache('pricing:', 'public:avail:');
  await sql`DELETE FROM audit_log WHERE created_at < NOW() - INTERVAL '2 days'`;
  await sql`
    INSERT INTO audit_log (actor_email, action, target_type, target_id, details)
    VALUES (${actorEmail}, ${action}, ${targetType}, ${targetId}, ${details})
  `;
}

async function dispatchReminderWebhook(
  booking: BookingRecord,
  kind: 'confirmed' | 'pregame',
) {
  const webhookUrl =
    process.env.WHATSAPP_WEBHOOK_URL || process.env.SMS_WEBHOOK_URL;
  const timeText = formatHourRange(booking.start_hour, booking.end_hour);
  const message =
    kind === 'confirmed'
      ? `Confirmed: ${booking.court_name} on ${booking.booking_date} (${timeText}) for ${booking.customer_name}.`
      : `Reminder: Your futsal game on ${booking.court_name} is today (${booking.booking_date}) at ${timeText}.`;

  if (webhookUrl) {
    try {
      await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: booking.customer_phone,
          kind,
          message,
          bookingId: booking.id,
        }),
      });
    } catch {
      // Non-fatal: DB timestamp still records reminder dispatch.
    }
  }
}

export const requireAdminSession = createServerFn({ method: 'GET' }).handler(
  async (): Promise<AdminSessionResult> => {
    return fetchServerSession();
  },
);

export const getAdminDashboardData = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await assertAdmin();

    let registeredUsers = 0;
    let totalBookings = 0;
    let confirmedBookings = 0;
    let pendingBookings = 0;
    let activeCourts = 3;

    try {
      const [userRows, courtRows, bookingCounts] = await Promise.all([
        sql`SELECT count(*)::int AS total FROM neon_auth."user"`,
        sql`SELECT count(*)::int AS total FROM court WHERE is_active = true`,
        sql`
          SELECT
            count(*)::int AS total,
            count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
            count(*) FILTER (WHERE status = 'pending')::int AS pending
          FROM booking
          WHERE status != 'cancelled' AND deleted_at IS NULL
        `,
      ]);

      registeredUsers =
        (userRows[0] as { total?: number } | undefined)?.total ?? 0;
      activeCourts =
        (courtRows[0] as { total?: number } | undefined)?.total || 3;
      const counts = bookingCounts[0] as
        | { total?: number; confirmed?: number; pending?: number }
        | undefined;
      totalBookings = counts?.total ?? 0;
      confirmedBookings = counts?.confirmed ?? 0;
      pendingBookings = counts?.pending ?? 0;
    } catch {
      // Keep defaults if query fails
    }

    return {
      user,
      stats: {
        registeredUsers,
        activeCourts,
        todayBookings: totalBookings,
        confirmedBookings,
        pendingBookings,
      },
    };
  },
);

export const getAdminDashboardCharts = createServerFn({ method: 'GET' }).handler(
  async () => {
    await assertAdmin();

    let courtBreakdown: Array<{
      court: string;
      confirmed: number;
      pending: number;
      hours: number;
    }> = [];
    let hourlyTrend: Array<{
      hour: string;
      bookings: number;
    }> = [];

    try {
      const [courtRowsRaw, bookingRowsRaw] = await Promise.all([
        sql`
          SELECT name
          FROM court
          WHERE is_active = true
          ORDER BY position ASC
        `,
        sql`
          SELECT court_name, start_hour, end_hour, status
          FROM booking
          WHERE status != 'cancelled' AND deleted_at IS NULL
        `,
      ]);
      const courtRows = courtRowsRaw as { name: string }[];
      const bookingRows = bookingRowsRaw as Array<{
        court_name: string;
        start_hour: number;
        end_hour: number;
        status: BookingStatus;
      }>;

      courtBreakdown = courtRows.map((c) => {
        const forCourt = bookingRows.filter((b) => b.court_name === c.name);
        return {
          court: c.name,
          confirmed: forCourt.filter((b) => b.status === 'confirmed').length,
          pending: forCourt.filter((b) => b.status === 'pending').length,
          hours: forCourt.reduce(
            (sum, b) => sum + Math.max(0, b.end_hour - b.start_hour),
            0,
          ),
        };
      });

      const hourBuckets = Array.from({ length: 16 }, (_, idx) => 6 + idx);
      hourlyTrend = hourBuckets.map((h) => {
        const period = h >= 12 ? 'PM' : 'AM';
        const label = `${h % 12 === 0 ? 12 : h % 12} ${period}`;
        const count = bookingRows.filter(
          (b) => h >= b.start_hour && h < b.end_hour,
        ).length;
        return { hour: label, bookings: count };
      });
    } catch {
      // Keep defaults if query fails
    }

    return {
      courtBreakdown,
      hourlyTrend,
    };
  },
);

export const getBookingsByDate = createServerFn({ method: 'GET' })
  .validator((date: string) => date)
  .handler(async ({ data: date }) => {
    const user = await assertAdmin();
    const { courts: courtRecords, pricing } = await getPricingConfig();
    const courts = courtRecords.map((row) => row.name);

    const rows = await sql`
      SELECT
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
        amount_paid,
        payment_remark,
        series_id,
        confirmed_reminder_sent_at::text AS confirmed_reminder_sent_at,
        pregame_reminder_sent_at::text AS pregame_reminder_sent_at
      FROM booking
      WHERE booking_date = ${date}::date AND status != 'cancelled' AND deleted_at IS NULL
      ORDER BY start_hour ASC, court_name ASC
    `;

    const blockedRows = (await sql`
      SELECT id, court_name, block_date::text AS block_date, start_hour, end_hour, reason, created_by
      FROM blocked_slot
      WHERE block_date = ${date}::date
      ORDER BY start_hour ASC, court_name ASC
    `) as BlockedSlotRecord[];

    return {
      user,
      date,
      hourlyRate: pricing.hourlyRate,
      pricing,
      courts,
      bookings: rows as BookingRecord[],
      blockedSlots: blockedRows,
    };
  });

export interface NotificationSettings {
  confirmBooking: boolean;
  pregameReminder: boolean;
  publicRequest: boolean;
  webhookUrl: string;
}

export const getCourtSettings = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await assertAdmin();
    const [{ courts, pricing }, notifRows] = await Promise.all([
      getPricingConfig(),
      sql`
        SELECT
          notify_confirm_booking,
          notify_pregame_reminder,
          notify_public_request,
          notify_webhook_url
        FROM club_settings
        WHERE id = 1
      ` as Promise<
        {
          notify_confirm_booking?: boolean;
          notify_pregame_reminder?: boolean;
          notify_public_request?: boolean;
          notify_webhook_url?: string | null;
        }[]
      >,
    ]);

    const n = notifRows[0];
    const notifications: NotificationSettings = {
      confirmBooking: n?.notify_confirm_booking ?? true,
      pregameReminder: n?.notify_pregame_reminder ?? true,
      publicRequest: n?.notify_public_request ?? true,
      webhookUrl: n?.notify_webhook_url ?? '',
    };

    return {
      user,
      hourlyRate: pricing.hourlyRate,
      pricing,
      courts,
      notifications,
    };
  },
);

export const saveNotificationSettings = createServerFn({ method: 'POST' })
  .validator((input: NotificationSettings) => input)
  .handler(async ({ data }) => {
    const user = await assertAdmin();
    const webhookUrl = data.webhookUrl.trim();

    await sql`
      INSERT INTO club_settings (
        id,
        hourly_rate,
        notify_confirm_booking,
        notify_pregame_reminder,
        notify_public_request,
        notify_webhook_url
      )
      VALUES (
        1,
        ${HOURLY_RATE_NPR},
        ${data.confirmBooking},
        ${data.pregameReminder},
        ${data.publicRequest},
        ${webhookUrl || null}
      )
      ON CONFLICT (id) DO UPDATE
      SET
        notify_confirm_booking = EXCLUDED.notify_confirm_booking,
        notify_pregame_reminder = EXCLUDED.notify_pregame_reminder,
        notify_public_request = EXCLUDED.notify_public_request,
        notify_webhook_url = EXCLUDED.notify_webhook_url,
        updated_at = NOW()
    `;

    await recordAuditLog(
      user.email,
      'settings.notifications_updated',
      'club_settings',
      '1',
      `Updated notification preferences (confirm=${data.confirmBooking}, pregame=${data.pregameReminder}, public=${data.publicRequest})`,
    );

    return {
      confirmBooking: data.confirmBooking,
      pregameReminder: data.pregameReminder,
      publicRequest: data.publicRequest,
      webhookUrl,
    } satisfies NotificationSettings;
  });

export const saveCourtSettings = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      courts: Array<{ name: string; hourlyRate: number | null }>;
      hourlyRate: number;
      peakHourlyRate: number;
      peakStartHour: number;
      peakEndHour: number;
    }) => input,
  )
  .handler(async ({ data }) => {
    const user = await assertAdmin();

    const cleanCourts = data.courts
      .map((c, index) => ({
        name: c.name.trim() || `Court ${index + 1}`,
        hourlyRate:
          typeof c.hourlyRate === 'number' && c.hourlyRate > 0
            ? Math.round(c.hourlyRate)
            : null,
      }))
      .slice(0, 12);

    if (cleanCourts.length < 1) {
      throw new Error('At least one court is required.');
    }

    const nextHourlyRate = Math.max(100, Math.round(data.hourlyRate));
    const nextPeakRate = Math.max(100, Math.round(data.peakHourlyRate));
    const nextPeakStart = Math.max(6, Math.min(21, data.peakStartHour));
    const nextPeakEnd = Math.max(nextPeakStart + 1, Math.min(22, data.peakEndHour));

    await sql`
      INSERT INTO club_settings (
        id,
        hourly_rate,
        peak_hourly_rate,
        peak_start_hour,
        peak_end_hour,
        updated_at
      )
      VALUES (
        1,
        ${nextHourlyRate},
        ${nextPeakRate},
        ${nextPeakStart},
        ${nextPeakEnd},
        NOW()
      )
      ON CONFLICT (id)
      DO UPDATE SET
        hourly_rate = EXCLUDED.hourly_rate,
        peak_hourly_rate = EXCLUDED.peak_hourly_rate,
        peak_start_hour = EXCLUDED.peak_start_hour,
        peak_end_hour = EXCLUDED.peak_end_hour,
        updated_at = NOW()
    `;

    const existingRows = (await sql`
      SELECT id, position, name, hourly_rate, is_active
      FROM court
      ORDER BY position ASC
    `) as CourtRecord[];

    for (let i = 0; i < cleanCourts.length; i++) {
      const position = i + 1;
      const nextCourt = cleanCourts[i];
      const prev = existingRows.find((r) => r.position === position);

      if (prev && prev.name !== nextCourt.name) {
        await sql`
          UPDATE booking
          SET court_name = ${nextCourt.name}
          WHERE court_name = ${prev.name}
        `;
        await sql`
          UPDATE blocked_slot
          SET court_name = ${nextCourt.name}
          WHERE court_name = ${prev.name}
        `;
      }

      await sql`
        INSERT INTO court (position, name, hourly_rate, is_active)
        VALUES (${position}, ${nextCourt.name}, ${nextCourt.hourlyRate}, true)
        ON CONFLICT (position)
        DO UPDATE SET
          name = EXCLUDED.name,
          hourly_rate = EXCLUDED.hourly_rate,
          is_active = true
      `;
    }

    await sql`
      UPDATE court
      SET is_active = false
      WHERE position > ${cleanCourts.length}
    `;

    const updated = await sql`
      SELECT id, position, name, hourly_rate, is_active
      FROM court
      WHERE is_active = true
      ORDER BY position ASC
    `;

    await recordAuditLog(
      user.email,
      'settings.courts_updated',
      'court',
      String(cleanCourts.length),
      `Updated ${cleanCourts.length} courts, base NPR ${nextHourlyRate}/hr, peak NPR ${nextPeakRate}/hr (${nextPeakStart}:00–${nextPeakEnd}:00)`,
    );

    const { pricing } = await getPricingConfig();
    return {
      hourlyRate: nextHourlyRate,
      pricing,
      courts: updated as CourtRecord[],
    };
  });

export const createBooking = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      court_name: string;
      customer_name: string;
      customer_phone: string;
      booking_date: string;
      start_hour: number;
      end_hour: number;
      status: BookingStatus;
      payment_status: PaymentStatus;
      payment_method: PaymentMethod;
      payment_reference?: string;
      amount_total?: number;
      amount_paid?: number;
      repeat_weeks?: number;
      repeat_dates?: string[];
    }) => input,
  )
  .handler(async ({ data }) => {
    const user = await assertAdmin();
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
    const customDates = Array.from(
      new Set((data.repeat_dates ?? []).filter(Boolean)),
    )
      .sort()
      .slice(0, 60);
    const repeatWeeks = Math.max(1, Math.min(12, data.repeat_weeks ?? 1));
    const targetDates =
      customDates.length > 0
        ? customDates
        : Array.from({ length: repeatWeeks }, (_, idx) =>
            addDaysToIsoDate(data.booking_date, idx * 7),
          );
    const seriesId =
      targetDates.length > 1
        ? `rec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        : null;

    const todayIso = new Date().toISOString().slice(0, 10);
    for (const targetDate of targetDates) {
      if (targetDate < todayIso) {
        throw new Error('Cannot book a past date.');
      }
      const conflict = await sql`
        SELECT id
        FROM booking
        WHERE court_name = ${data.court_name}
          AND booking_date = ${targetDate}::date
          AND deleted_at IS NULL
          AND status != 'cancelled'
          AND start_hour < ${data.end_hour}
          AND end_hour > ${data.start_hour}
        LIMIT 1
      `;
      if (conflict.length > 0) {
        throw new Error(
          `Slot is already booked on ${targetDate} for ${data.court_name}.`,
        );
      }

      const blocked = (await sql`
        SELECT reason
        FROM blocked_slot
        WHERE court_name = ${data.court_name}
          AND block_date = ${targetDate}::date
          AND start_hour < ${data.end_hour}
          AND end_hour > ${data.start_hour}
        LIMIT 1
      `) as { reason: string }[];
      if (blocked.length > 0) {
        throw new Error(
          `${data.court_name} is blocked on ${targetDate} (${blocked[0].reason}).`,
        );
      }
    }

    const { pricing } = await getPricingConfig();
    const total =
      data.amount_total ??
      calculateBookingPrice({
        courtName: data.court_name,
        startHour: data.start_hour,
        endHour: data.end_hour,
        pricing,
      });
    const paid =
      data.payment_status === 'paid'
        ? total
        : data.payment_status === 'unpaid'
          ? 0
          : Math.min(total, Math.max(0, data.amount_paid ?? 0));

    let firstCreated: BookingRecord | null = null;
    for (const targetDate of targetDates) {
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
          amount_paid,
          series_id,
          confirmed_reminder_sent_at
        )
        VALUES (
          ${data.court_name},
          ${data.customer_name},
          ${data.customer_phone},
          ${targetDate}::date,
          ${data.start_hour},
          ${data.end_hour},
          ${data.status},
          ${data.payment_status},
          ${data.payment_method},
          ${trimmedReference},
          ${total},
          ${paid},
          ${seriesId},
          ${data.status === 'confirmed' ? new Date().toISOString() : null}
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
          amount_total,
          amount_paid,
          payment_remark,
          series_id,
          confirmed_reminder_sent_at::text AS confirmed_reminder_sent_at,
          pregame_reminder_sent_at::text AS pregame_reminder_sent_at
      `;
      if (!firstCreated) {
        firstCreated = rows[0] as BookingRecord;
      }
    }

    if (firstCreated && firstCreated.status === 'confirmed') {
      await dispatchReminderWebhook(firstCreated, 'confirmed');
    }

    await recordAuditLog(
      user.email,
      targetDates.length > 1 ? 'booking.recurring_created' : 'booking.created',
      'booking',
      String(firstCreated?.id ?? ''),
      targetDates.length > 1
        ? `Created ${targetDates.length} bookings for ${data.customer_name} (${data.court_name}: ${targetDates.join(', ')})`
        : `Created ${data.status} booking for ${data.customer_name} (${data.court_name}, ${data.booking_date})`,
    );

    return firstCreated as BookingRecord;
  });

export const updateBookingStatus = createServerFn({ method: 'POST' })
  .validator((input: { id: number; status: BookingStatus }) => input)
  .handler(async ({ data }) => {
    const user = await assertAdmin();

    const rows = await sql`
      UPDATE booking
      SET
        status = ${data.status},
        confirmed_reminder_sent_at = CASE
          WHEN ${data.status} = 'confirmed' AND confirmed_reminder_sent_at IS NULL
          THEN NOW()
          ELSE confirmed_reminder_sent_at
        END
      WHERE id = ${data.id} AND deleted_at IS NULL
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
        amount_paid,
        payment_remark,
        confirmed_reminder_sent_at::text AS confirmed_reminder_sent_at,
        pregame_reminder_sent_at::text AS pregame_reminder_sent_at
    `;

    const updated = rows[0] as BookingRecord;
    if (updated) {
      if (updated.status === 'confirmed') {
        await dispatchReminderWebhook(updated, 'confirmed');
      }
      await recordAuditLog(
        user.email,
        'booking.status_changed',
        'booking',
        String(updated.id),
        `${updated.customer_name} (${updated.court_name}, ${updated.booking_date}) -> ${updated.status}`,
      );
    }

    return updated;
  });

export const updateBookingPayment = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      id: number;
      payment_status: PaymentStatus;
      payment_method: PaymentMethod;
      payment_reference?: string;
      amount_paid: number;
      remark?: string;
    }) => input,
  )
  .handler(async ({ data }) => {
    const user = await assertAdmin();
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

    const existingRows = (await sql`
      SELECT amount_total, payment_status, payment_method
      FROM booking
      WHERE id = ${data.id} AND deleted_at IS NULL
    `) as {
      amount_total: number;
      payment_status: PaymentStatus;
      payment_method: PaymentMethod;
    }[];
    const existing = existingRows[0];
    const total = existing?.amount_total ?? HOURLY_RATE_NPR;
    const trimmedRemark = data.remark?.trim() ?? '';

    if (
      existing?.payment_status === 'paid' &&
      (data.payment_status !== 'paid' ||
        data.payment_method !== existing.payment_method) &&
      !trimmedRemark
    ) {
      throw new Error(
        'A remark is required when reverting or changing a paid booking.',
      );
    }

    const nextPaid =
      data.payment_status === 'paid'
        ? total
        : data.payment_status === 'unpaid'
          ? 0
          : Math.min(total, Math.max(0, Math.round(data.amount_paid)));

    const rows = await sql`
      UPDATE booking
      SET
        payment_status = ${data.payment_status},
        payment_method = ${data.payment_method},
        payment_reference = ${trimmedReference},
        amount_paid = ${nextPaid},
        payment_remark = ${trimmedRemark || null}
      WHERE id = ${data.id} AND deleted_at IS NULL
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
        amount_paid,
        payment_remark,
        confirmed_reminder_sent_at::text AS confirmed_reminder_sent_at,
        pregame_reminder_sent_at::text AS pregame_reminder_sent_at
    `;

    const updated = rows[0] as BookingRecord;
    if (updated) {
      await recordAuditLog(
        user.email,
        'booking.payment_updated',
        'booking',
        String(updated.id),
        `${updated.customer_name}: ${updated.payment_status} via ${updated.payment_method} (NPR ${updated.amount_paid}/${updated.amount_total})${trimmedRemark ? ` — Remark: ${trimmedRemark}` : ''}`,
      );
    }

    return updated;
  });

export const sendPregameReminder = createServerFn({ method: 'POST' })
  .validator((input: { id: number }) => input)
  .handler(async ({ data }) => {
    const user = await assertAdmin();

    const rows = await sql`
      UPDATE booking
      SET pregame_reminder_sent_at = NOW()
      WHERE id = ${data.id} AND deleted_at IS NULL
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
        amount_paid,
        payment_remark,
        confirmed_reminder_sent_at::text AS confirmed_reminder_sent_at,
        pregame_reminder_sent_at::text AS pregame_reminder_sent_at
    `;

    const updated = rows[0] as BookingRecord;
    if (updated) {
      await dispatchReminderWebhook(updated, 'pregame');
      await recordAuditLog(
        user.email,
        'booking.reminder_sent',
        'booking',
        String(updated.id),
        `Sent pre-game reminder to ${updated.customer_name} (${updated.customer_phone})`,
      );
    }

    return updated;
  });

export const deleteBooking = createServerFn({ method: 'POST' })
  .validator((input: { id: number; remark?: string }) => input)
  .handler(async ({ data }) => {
    const user = await assertAdmin();
    const trimmedRemark = data.remark?.trim() ?? '';
    const rows = await sql`
      UPDATE booking
      SET
        deleted_at = NOW(),
        deleted_by = ${user.email},
        payment_remark = COALESCE(NULLIF(${trimmedRemark}, ''), payment_remark)
      WHERE id = ${data.id} AND deleted_at IS NULL
      RETURNING id, court_name, customer_name, booking_date::text AS booking_date
    `;
    const deleted = rows[0] as
      | {
          id: number;
          court_name: string;
          customer_name: string;
          booking_date: string;
        }
      | undefined;

    if (deleted) {
      await recordAuditLog(
        user.email,
        'booking.soft_deleted',
        'booking',
        String(deleted.id),
        `Moved booking for ${deleted.customer_name} (${deleted.court_name}, ${deleted.booking_date}) to Trash${trimmedRemark ? ` (${trimmedRemark})` : ''}`,
      );
    }

    return { deletedId: data.id };
  });

export const getTrashBookings = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await assertAdmin();

    const rows = await sql`
      SELECT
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
        amount_paid,
        deleted_at::text AS deleted_at,
        deleted_by
      FROM booking
      WHERE deleted_at IS NOT NULL
      ORDER BY deleted_at DESC
    `;

    return {
      user,
      bookings: rows as BookingRecord[],
    };
  },
);

export const restoreBooking = createServerFn({ method: 'POST' })
  .validator((input: { id: number }) => input)
  .handler(async ({ data }) => {
    const user = await assertAdmin();

    const rows = await sql`
      UPDATE booking
      SET deleted_at = NULL, deleted_by = NULL
      WHERE id = ${data.id} AND deleted_at IS NOT NULL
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
    const restored = rows[0] as BookingRecord | undefined;

    if (restored) {
      await recordAuditLog(
        user.email,
        'booking.restored',
        'booking',
        String(restored.id),
        `Restored booking for ${restored.customer_name} (${restored.court_name}, ${restored.booking_date})`,
      );
    }

    return { restored };
  });

export const permanentlyDeleteBooking = createServerFn({ method: 'POST' })
  .validator((input: { id: number }) => input)
  .handler(async ({ data }) => {
    const user = await assertAdmin();

    const rows = await sql`
      DELETE FROM booking
      WHERE id = ${data.id} AND deleted_at IS NOT NULL
      RETURNING id, court_name, customer_name, booking_date::text AS booking_date
    `;
    const purged = rows[0] as
      | {
          id: number;
          court_name: string;
          customer_name: string;
          booking_date: string;
        }
      | undefined;

    if (purged) {
      await recordAuditLog(
        user.email,
        'booking.permanently_deleted',
        'booking',
        String(purged.id),
        `Permanently deleted booking for ${purged.customer_name} (${purged.court_name}, ${purged.booking_date})`,
      );
    }

    return { deletedId: data.id };
  });

export const getAuditLogs = createServerFn({ method: 'GET' })
  .validator((input?: { limit?: number }) => input ?? {})
  .handler(async ({ data }) => {
    const user = await assertAdmin();
    const limit = Math.min(1000, Math.max(20, data?.limit ?? 20));

    await sql`DELETE FROM audit_log WHERE created_at < NOW() - INTERVAL '2 days'`;

    const [rows, countRows] = await Promise.all([
      sql`
        SELECT
          id,
          actor_email,
          action,
          target_type,
          target_id,
          details,
          created_at::text AS created_at
        FROM audit_log
        WHERE created_at >= NOW() - INTERVAL '2 days'
        ORDER BY created_at DESC
        LIMIT ${limit}
      `,
      sql`
        SELECT COUNT(*)::int AS total
        FROM audit_log
        WHERE created_at >= NOW() - INTERVAL '2 days'
      ` as Promise<{ total: number }[]>,
    ]);

    return {
      user,
      logs: rows as AuditLogRecord[],
      totalCount: countRows[0]?.total ?? rows.length,
      limit,
    };
  });

export const createBlockedSlot = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      court_name: string;
      block_date: string;
      start_hour: number;
      end_hour: number;
      reason: string;
    }) => input,
  )
  .handler(async ({ data }) => {
    const user = await assertAdmin();
    const reason = data.reason.trim() || 'Maintenance';

    const rows = await sql`
      INSERT INTO blocked_slot (court_name, block_date, start_hour, end_hour, reason, created_by)
      VALUES (${data.court_name}, ${data.block_date}::date, ${data.start_hour}, ${data.end_hour}, ${reason}, ${user.email})
      RETURNING id, court_name, block_date::text AS block_date, start_hour, end_hour, reason, created_by
    `;
    const created = rows[0] as BlockedSlotRecord;

    await recordAuditLog(
      user.email,
      'court.slot_blocked',
      'blocked_slot',
      String(created.id),
      `Blocked ${created.court_name} on ${created.block_date} (${formatHourRange(created.start_hour, created.end_hour)}): ${reason}`,
    );

    return created;
  });

export const deleteBlockedSlot = createServerFn({ method: 'POST' })
  .validator((input: { id: number }) => input)
  .handler(async ({ data }) => {
    const user = await assertAdmin();

    const rows = await sql`
      DELETE FROM blocked_slot
      WHERE id = ${data.id}
      RETURNING id, court_name, block_date::text AS block_date, reason
    `;
    const removed = rows[0] as
      | { id: number; court_name: string; block_date: string; reason: string }
      | undefined;

    if (removed) {
      await recordAuditLog(
        user.email,
        'court.slot_unblocked',
        'blocked_slot',
        String(removed.id),
        `Unblocked ${removed.court_name} on ${removed.block_date} (${removed.reason})`,
      );
    }

    return { deletedId: data.id };
  });

export const getCustomers = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await assertAdmin();

    const rows = await sql`
      WITH agg AS (
        SELECT
          customer_phone AS phone,
          MAX(customer_name) AS name,
          count(*)::int AS total_bookings,
          count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed_bookings,
          COALESCE(SUM(amount_paid), 0)::int AS total_spent,
          MAX(booking_date)::text AS last_booking_date
        FROM booking
        WHERE deleted_at IS NULL AND customer_phone != ''
        GROUP BY customer_phone
      )
      SELECT
        COALESCE(agg.phone, cp.phone) AS phone,
        COALESCE(NULLIF(agg.name, ''), cp.name, 'Unknown') AS name,
        COALESCE(agg.total_bookings, 0)::int AS total_bookings,
        COALESCE(agg.confirmed_bookings, 0)::int AS confirmed_bookings,
        COALESCE(agg.total_spent, 0)::int AS total_spent,
        agg.last_booking_date,
        COALESCE(cp.no_show_count, 0)::int AS no_show_count,
        COALESCE(cp.private_note, '') AS private_note
      FROM agg
      FULL OUTER JOIN customer_profile cp ON cp.phone = agg.phone
      ORDER BY total_bookings DESC, name ASC
    `;

    return {
      user,
      customers: rows as CustomerSummary[],
    };
  },
);

export const getCustomerHistory = createServerFn({ method: 'GET' })
  .validator((phone: string) => phone)
  .handler(async ({ data: phone }) => {
    await assertAdmin();

    const rows = await sql`
      SELECT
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
      FROM booking
      WHERE customer_phone = ${phone} AND deleted_at IS NULL
      ORDER BY booking_date DESC, start_hour DESC
      LIMIT 20
    `;

    return rows as BookingRecord[];
  });

export const saveCustomerProfile = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      phone: string;
      name: string;
      no_show_count: number;
      private_note: string;
    }) => input,
  )
  .handler(async ({ data }) => {
    const user = await assertAdmin();
    const noShows = Math.max(0, Math.round(data.no_show_count));
    const note = data.private_note.trim();

    const rows = await sql`
      INSERT INTO customer_profile (phone, name, no_show_count, private_note, updated_at)
      VALUES (${data.phone}, ${data.name}, ${noShows}, ${note}, NOW())
      ON CONFLICT (phone)
      DO UPDATE SET
        name = EXCLUDED.name,
        no_show_count = EXCLUDED.no_show_count,
        private_note = EXCLUDED.private_note,
        updated_at = NOW()
      RETURNING phone, name, no_show_count, private_note
    `;

    await recordAuditLog(
      user.email,
      'customer.profile_updated',
      'customer_profile',
      data.phone,
      `Updated ${data.name} (${data.phone}): no-shows=${noShows}${note ? `, note="${note}"` : ''}`,
    );

    return rows[0] as {
      phone: string;
      name: string;
      no_show_count: number;
      private_note: string;
    };
  });
