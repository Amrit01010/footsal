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
import {
  getTodayIsoDate,
  normalizeMembershipPhone,
  type MembershipHourLedgerRecord,
  type MembershipPaymentMethod,
  type MembershipPaymentRecord,
  type MembershipPaymentStatus,
  type MembershipPlanRecord,
  type MembershipRecord,
} from './membership-helpers';

export type {
  MembershipHourLedgerRecord,
  MembershipPaymentMethod,
  MembershipPaymentRecord,
  MembershipPaymentStatus,
  MembershipPlanRecord,
  MembershipRecord,
} from './membership-helpers';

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
  invalidateCache('pricing:', 'public:avail:', 'cust-search:');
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

function readSideNavCollapsedCookie(cookieHeader: string): boolean {
  for (const part of cookieHeader.split(';')) {
    const [rawKey, ...rest] = part.trim().split('=');
    if (rawKey === 'fc_admin_sidenav_collapsed') {
      return rest.join('=') === '1';
    }
  }
  return false;
}

export const requireAdminSession = createServerFn({ method: 'GET' }).handler(
  async (): Promise<AdminSessionResult & { sideNavCollapsed: boolean }> => {
    const session = await fetchServerSession();
    const cookieHeader = getRequestHeaders().get('cookie') ?? '';
    return {
      ...session,
      sideNavCollapsed: readSideNavCollapsedCookie(cookieHeader),
    };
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
        membership_id,
        membership_hours_used,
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

export interface CustomerQuickMatch {
  name: string;
  phone: string;
  has_active_membership: boolean;
  membership_hours_remaining: number | null;
}

export const searchCustomersForBooking = createServerFn({ method: 'GET' })
  .validator((input: { query: string }) => input)
  .handler(async ({ data }): Promise<CustomerQuickMatch[]> => {
    await assertAdmin();
    const q = data.query.trim();
    if (q.length < 2) return [];

    return getOrSetCache(`cust-search:${q.toLowerCase()}`, 30_000, async () => {
      const pattern = `%${q}%`;
      const todayIso = getTodayIsoDate();

      const rows = await sql`
        WITH candidates AS (
          SELECT
            phone,
            MAX(member_name) AS name,
            BOOL_OR(expiry_date >= ${todayIso}::date AND hours_remaining > 0) AS has_active_membership,
            MAX(CASE WHEN expiry_date >= ${todayIso}::date THEN hours_remaining ELSE NULL END)::int AS membership_hours_remaining
          FROM membership
          WHERE phone != ''
            AND (member_name ILIKE ${pattern} OR phone ILIKE ${pattern})
          GROUP BY phone

          UNION ALL

          SELECT
            phone,
            name,
            FALSE AS has_active_membership,
            NULL::int AS membership_hours_remaining
          FROM customer_profile
          WHERE phone != ''
            AND (name ILIKE ${pattern} OR phone ILIKE ${pattern})

          UNION ALL

          SELECT
            customer_phone AS phone,
            MAX(customer_name) AS name,
            FALSE AS has_active_membership,
            NULL::int AS membership_hours_remaining
          FROM booking
          WHERE deleted_at IS NULL
            AND customer_phone != ''
            AND (customer_name ILIKE ${pattern} OR customer_phone ILIKE ${pattern})
          GROUP BY customer_phone
        )
        SELECT
          phone,
          MAX(NULLIF(name, '')) AS name,
          BOOL_OR(has_active_membership) AS has_active_membership,
          MAX(membership_hours_remaining)::int AS membership_hours_remaining
        FROM candidates
        GROUP BY phone
        HAVING MAX(NULLIF(name, '')) IS NOT NULL
        ORDER BY BOOL_OR(has_active_membership) DESC, MAX(NULLIF(name, '')) ASC
        LIMIT 20
      `;

      return rows as CustomerQuickMatch[];
    });
  });

export const lookupActiveMembershipByPhone = createServerFn({ method: 'GET' })
  .validator((input: { phone: string }) => input)
  .handler(async ({ data }): Promise<MembershipRecord | null> => {
    await assertAdmin();
    const phone = normalizeMembershipPhone(data.phone);
    if (!phone) return null;
    const todayIso = getTodayIsoDate();
    const rows = await sql`
      SELECT
        id,
        member_name,
        contact_person,
        phone,
        plan_id,
        plan_name,
        plan_price_npr,
        plan_included_hours,
        plan_validity_days,
        start_date::text AS start_date,
        expiry_date::text AS expiry_date,
        hours_remaining,
        payment_status,
        created_at::text AS created_at,
        updated_at::text AS updated_at
      FROM membership
      WHERE phone = ${phone}
        AND expiry_date >= ${todayIso}::date
      ORDER BY hours_remaining DESC, expiry_date ASC, id DESC
      LIMIT 1
    `;
    return (rows[0] as MembershipRecord | undefined) ?? null;
  });

async function deductMembershipHoursForBooking(params: {
  membershipId: number;
  bookingId: number;
  bookingDate: string;
  hours: number;
  note: string;
  recordedBy: string;
}): Promise<number> {
  const { membershipId, bookingId, bookingDate, hours, note, recordedBy } =
    params;
  if (hours <= 0) return 0;

  const todayIso = getTodayIsoDate();
  const memberRows = (await sql`
    SELECT id, expiry_date::text AS expiry_date, hours_remaining
    FROM membership
    WHERE id = ${membershipId}
    LIMIT 1
  `) as { id: number; expiry_date: string; hours_remaining: number }[];
  const member = memberRows[0];
  if (!member) {
    throw new Error('Linked membership was not found.');
  }
  if (member.expiry_date < todayIso || member.expiry_date < bookingDate) {
    throw new Error(
      `Membership expired on ${member.expiry_date} and cannot be used.`,
    );
  }

  const updatedRows = (await sql`
    UPDATE membership
    SET
      hours_remaining = hours_remaining - ${hours},
      updated_at = NOW()
    WHERE id = ${membershipId}
      AND expiry_date >= ${todayIso}::date
      AND expiry_date >= ${bookingDate}::date
      AND hours_remaining >= ${hours}
    RETURNING hours_remaining
  `) as { hours_remaining: number }[];

  if (updatedRows.length === 0) {
    throw new Error(
      `Not enough membership hours remaining (needs ${hours} hrs, ${member.hours_remaining} hrs left).`,
    );
  }

  const balanceAfter = updatedRows[0].hours_remaining;
  await sql`
    INSERT INTO membership_hour_ledger (
      membership_id,
      booking_id,
      delta_hours,
      balance_after,
      event_type,
      note,
      recorded_by
    )
    VALUES (
      ${membershipId},
      ${bookingId},
      ${-hours},
      ${balanceAfter},
      'used',
      ${note},
      ${recordedBy}
    )
  `;

  return balanceAfter;
}

async function returnMembershipHoursForBooking(params: {
  membershipId: number;
  bookingId: number;
  hours: number;
  note: string;
  recordedBy: string;
}): Promise<number | null> {
  const { membershipId, bookingId, hours, note, recordedBy } = params;
  if (hours <= 0) return null;

  const updatedRows = (await sql`
    UPDATE membership
    SET
      hours_remaining = hours_remaining + ${hours},
      updated_at = NOW()
    WHERE id = ${membershipId}
    RETURNING hours_remaining
  `) as { hours_remaining: number }[];

  if (updatedRows.length === 0) return null;

  const balanceAfter = updatedRows[0].hours_remaining;
  await sql`
    INSERT INTO membership_hour_ledger (
      membership_id,
      booking_id,
      delta_hours,
      balance_after,
      event_type,
      note,
      recorded_by
    )
    VALUES (
      ${membershipId},
      ${bookingId},
      ${hours},
      ${balanceAfter},
      'returned',
      ${note},
      ${recordedBy}
    )
  `;

  return balanceAfter;
}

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
      membership_id?: number;
      use_membership_hours?: boolean;
    }) => input,
  )
  .handler(async ({ data }) => {
    const user = await assertAdmin();
    const useMembership = Boolean(data.use_membership_hours && data.membership_id);
    if (!useMembership) {
      const refErr = validatePaymentReference(
        data.payment_method,
        data.payment_reference,
      );
      if (refErr) {
        throw new Error(refErr);
      }
    }
    const trimmedReference =
      useMembership || data.payment_method === 'cash'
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

    const hoursPerBooking = Math.max(1, data.end_hour - data.start_hour);
    const totalMembershipHours = useMembership ? hoursPerBooking : 0;

    if (useMembership && data.membership_id) {
      const memberRows = (await sql`
        SELECT id, expiry_date::text AS expiry_date, hours_remaining
        FROM membership
        WHERE id = ${data.membership_id}
        LIMIT 1
      `) as { id: number; expiry_date: string; hours_remaining: number }[];
      const member = memberRows[0];
      if (!member) {
        throw new Error('Selected membership was not found.');
      }
      const maxTargetDate = targetDates[targetDates.length - 1] ?? todayIso;
      if (member.expiry_date < todayIso || member.expiry_date < maxTargetDate) {
        throw new Error(
          `Membership expires on ${member.expiry_date} and cannot cover bookings after that date.`,
        );
      }
      const totalNeeded = hoursPerBooking * targetDates.length;
      if (data.status === 'confirmed' && member.hours_remaining < totalNeeded) {
        throw new Error(
          `Not enough membership hours remaining (needs ${totalNeeded} hrs for ${targetDates.length} booking${targetDates.length > 1 ? 's' : ''}, ${member.hours_remaining} hrs left).`,
        );
      }
    }

    const { pricing } = await getPricingConfig();
    const total = useMembership
      ? 0
      : (data.amount_total ??
        calculateBookingPrice({
          courtName: data.court_name,
          startHour: data.start_hour,
          endHour: data.end_hour,
          pricing,
        }));
    const paid = useMembership
      ? 0
      : data.payment_status === 'paid'
        ? total
        : data.payment_status === 'unpaid'
          ? 0
          : Math.min(total, Math.max(0, data.amount_paid ?? 0));
    const effectivePaymentStatus: PaymentStatus = useMembership
      ? 'paid'
      : data.payment_status;
    const effectivePaymentMethod: PaymentMethod = useMembership
      ? 'cash'
      : data.payment_method;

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
          membership_id,
          membership_hours_used,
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
          ${effectivePaymentStatus},
          ${effectivePaymentMethod},
          ${trimmedReference},
          ${total},
          ${paid},
          ${seriesId},
          ${useMembership ? (data.membership_id ?? null) : null},
          ${totalMembershipHours},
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
          membership_id,
          membership_hours_used,
          confirmed_reminder_sent_at::text AS confirmed_reminder_sent_at,
          pregame_reminder_sent_at::text AS pregame_reminder_sent_at
      `;
      const createdRow = rows[0] as BookingRecord;
      if (
        useMembership &&
        data.membership_id &&
        createdRow.status === 'confirmed'
      ) {
        await deductMembershipHoursForBooking({
          membershipId: data.membership_id,
          bookingId: createdRow.id,
          bookingDate: createdRow.booking_date,
          hours: hoursPerBooking,
          note: `${data.court_name} on ${createdRow.booking_date} (${formatHourRange(data.start_hour, data.end_hour)})`,
          recordedBy: user.email,
        });
      }
      if (!firstCreated) {
        firstCreated = createdRow;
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

    const prevRows = (await sql`
      SELECT
        id,
        status,
        court_name,
        booking_date::text AS booking_date,
        start_hour,
        end_hour,
        membership_id,
        membership_hours_used
      FROM booking
      WHERE id = ${data.id} AND deleted_at IS NULL
      LIMIT 1
    `) as {
      id: number;
      status: BookingStatus;
      court_name: string;
      booking_date: string;
      start_hour: number;
      end_hour: number;
      membership_id: number | null;
      membership_hours_used: number;
    }[];
    const prev = prevRows[0];
    if (!prev) {
      throw new Error('Booking not found.');
    }

    if (
      prev.status !== 'confirmed' &&
      data.status === 'confirmed' &&
      prev.membership_id &&
      prev.membership_hours_used > 0
    ) {
      await deductMembershipHoursForBooking({
        membershipId: prev.membership_id,
        bookingId: prev.id,
        bookingDate: prev.booking_date,
        hours: prev.membership_hours_used,
        note: `Confirmed ${prev.court_name} on ${prev.booking_date} (${formatHourRange(prev.start_hour, prev.end_hour)})`,
        recordedBy: user.email,
      });
    }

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
        series_id,
        membership_id,
        membership_hours_used,
        confirmed_reminder_sent_at::text AS confirmed_reminder_sent_at,
        pregame_reminder_sent_at::text AS pregame_reminder_sent_at
    `;

    const updated = rows[0] as BookingRecord;
    if (
      prev.status === 'confirmed' &&
      updated.status !== 'confirmed' &&
      prev.membership_id &&
      prev.membership_hours_used > 0
    ) {
      await returnMembershipHoursForBooking({
        membershipId: prev.membership_id,
        bookingId: prev.id,
        hours: prev.membership_hours_used,
        note: `Returned (${updated.status}): ${prev.court_name} on ${prev.booking_date} (${formatHourRange(prev.start_hour, prev.end_hour)})`,
        recordedBy: user.email,
      });
    }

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
      RETURNING
        id,
        status,
        court_name,
        customer_name,
        booking_date::text AS booking_date,
        start_hour,
        end_hour,
        membership_id,
        membership_hours_used
    `;
    const deleted = rows[0] as
      | {
          id: number;
          status: BookingStatus;
          court_name: string;
          customer_name: string;
          booking_date: string;
          start_hour: number;
          end_hour: number;
          membership_id: number | null;
          membership_hours_used: number;
        }
      | undefined;

    if (deleted) {
      if (
        deleted.status === 'confirmed' &&
        deleted.membership_id &&
        deleted.membership_hours_used > 0
      ) {
        await returnMembershipHoursForBooking({
          membershipId: deleted.membership_id,
          bookingId: deleted.id,
          hours: deleted.membership_hours_used,
          note: `Returned (moved to trash): ${deleted.court_name} on ${deleted.booking_date} (${formatHourRange(deleted.start_hour, deleted.end_hour)})`,
          recordedBy: user.email,
        });
      }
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

    const prevRows = (await sql`
      SELECT
        id,
        status,
        court_name,
        booking_date::text AS booking_date,
        start_hour,
        end_hour,
        membership_id,
        membership_hours_used
      FROM booking
      WHERE id = ${data.id} AND deleted_at IS NOT NULL
      LIMIT 1
    `) as {
      id: number;
      status: BookingStatus;
      court_name: string;
      booking_date: string;
      start_hour: number;
      end_hour: number;
      membership_id: number | null;
      membership_hours_used: number;
    }[];
    const prev = prevRows[0];
    if (
      prev &&
      prev.status === 'confirmed' &&
      prev.membership_id &&
      prev.membership_hours_used > 0
    ) {
      await deductMembershipHoursForBooking({
        membershipId: prev.membership_id,
        bookingId: prev.id,
        bookingDate: prev.booking_date,
        hours: prev.membership_hours_used,
        note: `Restored ${prev.court_name} on ${prev.booking_date} (${formatHourRange(prev.start_hour, prev.end_hour)})`,
        recordedBy: user.email,
      });
    }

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
        amount_paid,
        membership_id,
        membership_hours_used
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

function validatePlanInput(input: {
  name: string;
  price_npr: number;
  included_hours: number;
  validity_days: number;
}) {
  const name = input.name.trim();
  if (!name) {
    throw new Error('Plan name is required.');
  }
  const priceNpr = Math.round(input.price_npr);
  const includedHours = Math.round(input.included_hours);
  const validityDays = Math.round(input.validity_days);
  if (!Number.isFinite(priceNpr) || priceNpr < 0) {
    throw new Error('Price must be 0 or greater.');
  }
  if (!Number.isFinite(includedHours) || includedHours <= 0) {
    throw new Error('Included hours must be greater than 0.');
  }
  if (!Number.isFinite(validityDays) || validityDays <= 0) {
    throw new Error('Validity days must be greater than 0.');
  }
  return { name, priceNpr, includedHours, validityDays };
}

export const getMembershipPlans = createServerFn({ method: 'GET' }).handler(
  async (): Promise<MembershipPlanRecord[]> => {
    await assertAdmin();
    const rows = await sql`
      SELECT
        id,
        name,
        price_npr,
        included_hours,
        validity_days,
        is_active,
        created_at::text AS created_at,
        updated_at::text AS updated_at
      FROM membership_plan
      ORDER BY is_active DESC, id ASC
    `;
    return rows as MembershipPlanRecord[];
  },
);

export const createMembershipPlan = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      name: string;
      price_npr: number;
      included_hours: number;
      validity_days: number;
      is_active?: boolean;
    }) => input,
  )
  .handler(async ({ data }): Promise<MembershipPlanRecord> => {
    const user = await assertAdmin();
    const { name, priceNpr, includedHours, validityDays } =
      validatePlanInput(data);
    const isActive = data.is_active ?? true;

    const rows = await sql`
      INSERT INTO membership_plan (name, price_npr, included_hours, validity_days, is_active)
      VALUES (${name}, ${priceNpr}, ${includedHours}, ${validityDays}, ${isActive})
      RETURNING
        id,
        name,
        price_npr,
        included_hours,
        validity_days,
        is_active,
        created_at::text AS created_at,
        updated_at::text AS updated_at
    `;
    const created = rows[0] as MembershipPlanRecord;

    await recordAuditLog(
      user.email,
      'membership_plan.created',
      'membership_plan',
      String(created.id),
      `Created plan "${created.name}" (Rs. ${created.price_npr}, ${created.included_hours}h, ${created.validity_days}d)`,
    );

    return created;
  });

export const updateMembershipPlan = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      id: number;
      name: string;
      price_npr: number;
      included_hours: number;
      validity_days: number;
      is_active: boolean;
    }) => input,
  )
  .handler(async ({ data }): Promise<MembershipPlanRecord> => {
    const user = await assertAdmin();
    const { name, priceNpr, includedHours, validityDays } =
      validatePlanInput(data);

    const rows = await sql`
      UPDATE membership_plan
      SET
        name = ${name},
        price_npr = ${priceNpr},
        included_hours = ${includedHours},
        validity_days = ${validityDays},
        is_active = ${data.is_active},
        updated_at = NOW()
      WHERE id = ${data.id}
      RETURNING
        id,
        name,
        price_npr,
        included_hours,
        validity_days,
        is_active,
        created_at::text AS created_at,
        updated_at::text AS updated_at
    `;
    const updated = rows[0] as MembershipPlanRecord | undefined;
    if (!updated) {
      throw new Error('Membership plan not found.');
    }

    await recordAuditLog(
      user.email,
      'membership_plan.updated',
      'membership_plan',
      String(updated.id),
      `Updated plan "${updated.name}" (Rs. ${updated.price_npr}, ${updated.included_hours}h, ${updated.validity_days}d, active=${updated.is_active})`,
    );

    return updated;
  });

export const toggleMembershipPlanActive = createServerFn({ method: 'POST' })
  .validator((input: { id: number; is_active: boolean }) => input)
  .handler(async ({ data }): Promise<MembershipPlanRecord> => {
    const user = await assertAdmin();
    const rows = await sql`
      UPDATE membership_plan
      SET is_active = ${data.is_active}, updated_at = NOW()
      WHERE id = ${data.id}
      RETURNING
        id,
        name,
        price_npr,
        included_hours,
        validity_days,
        is_active,
        created_at::text AS created_at,
        updated_at::text AS updated_at
    `;
    const updated = rows[0] as MembershipPlanRecord | undefined;
    if (!updated) {
      throw new Error('Membership plan not found.');
    }

    await recordAuditLog(
      user.email,
      'membership_plan.toggled',
      'membership_plan',
      String(updated.id),
      `${updated.is_active ? 'Activated' : 'Deactivated'} plan "${updated.name}"`,
    );

    return updated;
  });

function validateMembershipPayment(
  method: MembershipPaymentMethod,
  status: MembershipPaymentStatus,
  reference?: string,
) {
  if (method !== 'cash' && method !== 'fonepay' && method !== 'bank') {
    throw new Error('Invalid payment method.');
  }
  const refError = validatePaymentReference(
    method,
    reference,
    status === 'paid',
  );
  if (refError) {
    throw new Error(refError);
  }
  const trimmedRef = (reference ?? '').trim();
  return status === 'paid' && method !== 'cash' ? trimmedRef || null : null;
}

export const getMemberships = createServerFn({ method: 'GET' }).handler(
  async (): Promise<MembershipRecord[]> => {
    await assertAdmin();
    const rows = await sql`
      SELECT
        id,
        member_name,
        contact_person,
        phone,
        plan_id,
        plan_name,
        plan_price_npr,
        plan_included_hours,
        plan_validity_days,
        start_date::text AS start_date,
        expiry_date::text AS expiry_date,
        hours_remaining,
        payment_status,
        created_at::text AS created_at,
        updated_at::text AS updated_at
      FROM membership
      ORDER BY expiry_date DESC, id DESC
    `;
    return rows as MembershipRecord[];
  },
);

export const getMembershipDetail = createServerFn({ method: 'GET' })
  .validator((input: { id: number }) => input)
  .handler(
    async ({
      data,
    }): Promise<{
      membership: MembershipRecord;
      payments: MembershipPaymentRecord[];
      ledger: MembershipHourLedgerRecord[];
    }> => {
      await assertAdmin();
      const [memberRows, paymentRows, ledgerRows] = await Promise.all([
        sql`
          SELECT
            id,
            member_name,
            contact_person,
            phone,
            plan_id,
            plan_name,
            plan_price_npr,
            plan_included_hours,
            plan_validity_days,
            start_date::text AS start_date,
            expiry_date::text AS expiry_date,
            hours_remaining,
            payment_status,
            created_at::text AS created_at,
            updated_at::text AS updated_at
          FROM membership
          WHERE id = ${data.id}
          LIMIT 1
        `,
        sql`
          SELECT
            id,
            membership_id,
            plan_name,
            amount_npr,
            payment_method,
            payment_reference,
            kind,
            recorded_by,
            created_at::text AS created_at
          FROM membership_payment
          WHERE membership_id = ${data.id}
          ORDER BY created_at DESC, id DESC
        `,
        sql`
          SELECT
            id,
            membership_id,
            booking_id,
            delta_hours,
            balance_after,
            event_type,
            note,
            recorded_by,
            created_at::text AS created_at
          FROM membership_hour_ledger
          WHERE membership_id = ${data.id}
          ORDER BY created_at DESC, id DESC
        `,
      ]);

      const membership = memberRows[0] as MembershipRecord | undefined;
      if (!membership) {
        throw new Error('Membership not found.');
      }

      return {
        membership,
        payments: paymentRows as MembershipPaymentRecord[],
        ledger: ledgerRows as MembershipHourLedgerRecord[],
      };
    },
  );

export const createMembership = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      member_name: string;
      contact_person: string;
      phone: string;
      plan_id: number;
      start_date: string;
      payment_method: MembershipPaymentMethod;
      payment_status: MembershipPaymentStatus;
      payment_reference?: string;
    }) => input,
  )
  .handler(async ({ data }): Promise<MembershipRecord> => {
    const user = await assertAdmin();
    const memberName = data.member_name.trim();
    const contactPerson = data.contact_person.trim();
    const phone = normalizeMembershipPhone(data.phone);
    if (!memberName) {
      throw new Error('Player or team name is required.');
    }
    if (!phone) {
      throw new Error('Phone number is required.');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.start_date)) {
      throw new Error('Start date must be a valid YYYY-MM-DD date.');
    }
    if (data.payment_status !== 'paid' && data.payment_status !== 'unpaid') {
      throw new Error('Invalid payment status.');
    }
    const paymentRef = validateMembershipPayment(
      data.payment_method,
      data.payment_status,
      data.payment_reference,
    );

    const planRows = await sql`
      SELECT id, name, price_npr, included_hours, validity_days, is_active
      FROM membership_plan
      WHERE id = ${data.plan_id}
      LIMIT 1
    `;
    const plan = planRows[0] as MembershipPlanRecord | undefined;
    if (!plan) {
      throw new Error('Selected membership plan was not found.');
    }
    if (!plan.is_active) {
      throw new Error('Selected membership plan is inactive.');
    }

    const expiryDate = addDaysToIsoDate(data.start_date, plan.validity_days);

    const insertedRows = await sql`
      INSERT INTO membership (
        member_name,
        contact_person,
        phone,
        plan_id,
        plan_name,
        plan_price_npr,
        plan_included_hours,
        plan_validity_days,
        start_date,
        expiry_date,
        hours_remaining,
        payment_status
      )
      VALUES (
        ${memberName},
        ${contactPerson},
        ${phone},
        ${plan.id},
        ${plan.name},
        ${plan.price_npr},
        ${plan.included_hours},
        ${plan.validity_days},
        ${data.start_date}::date,
        ${expiryDate}::date,
        ${plan.included_hours},
        ${data.payment_status}
      )
      RETURNING
        id,
        member_name,
        contact_person,
        phone,
        plan_id,
        plan_name,
        plan_price_npr,
        plan_included_hours,
        plan_validity_days,
        start_date::text AS start_date,
        expiry_date::text AS expiry_date,
        hours_remaining,
        payment_status,
        created_at::text AS created_at,
        updated_at::text AS updated_at
    `;
    const created = insertedRows[0] as MembershipRecord;

    await Promise.all([
      sql`
        INSERT INTO membership_payment (
          membership_id,
          plan_name,
          amount_npr,
          payment_method,
          payment_reference,
          kind,
          recorded_by
        )
        VALUES (
          ${created.id},
          ${plan.name},
          ${plan.price_npr},
          ${data.payment_method},
          ${paymentRef},
          'initial',
          ${user.email}
        )
      `,
      sql`
        INSERT INTO membership_hour_ledger (
          membership_id,
          delta_hours,
          balance_after,
          event_type,
          note,
          recorded_by
        )
        VALUES (
          ${created.id},
          ${plan.included_hours},
          ${plan.included_hours},
          'added',
          ${`Initial plan: ${plan.name}`},
          ${user.email}
        )
      `,
    ]);

    await recordAuditLog(
      user.email,
      'membership.created',
      'membership',
      String(created.id),
      `Added member "${created.member_name}" (${created.phone}) on "${plan.name}" (${plan.included_hours}h, ${data.payment_method}/${data.payment_status})`,
    );

    return created;
  });

export const renewMembership = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      membership_id: number;
      plan_id: number;
      payment_method: MembershipPaymentMethod;
      payment_status: MembershipPaymentStatus;
      payment_reference?: string;
    }) => input,
  )
  .handler(
    async ({
      data,
    }): Promise<{
      membership: MembershipRecord;
      payments: MembershipPaymentRecord[];
      ledger: MembershipHourLedgerRecord[];
    }> => {
      const user = await assertAdmin();
      if (data.payment_status !== 'paid' && data.payment_status !== 'unpaid') {
        throw new Error('Invalid payment status.');
      }
      const paymentRef = validateMembershipPayment(
        data.payment_method,
        data.payment_status,
        data.payment_reference,
      );

      const [memberRows, planRows] = await Promise.all([
        sql`
          SELECT
            id,
            member_name,
            expiry_date::text AS expiry_date,
            hours_remaining
          FROM membership
          WHERE id = ${data.membership_id}
          LIMIT 1
        `,
        sql`
          SELECT id, name, price_npr, included_hours, validity_days, is_active
          FROM membership_plan
          WHERE id = ${data.plan_id}
          LIMIT 1
        `,
      ]);

      const existing = memberRows[0] as
        | {
            id: number;
            member_name: string;
            expiry_date: string;
            hours_remaining: number;
          }
        | undefined;
      if (!existing) {
        throw new Error('Membership not found.');
      }

      const plan = planRows[0] as MembershipPlanRecord | undefined;
      if (!plan) {
        throw new Error('Selected membership plan was not found.');
      }
      if (!plan.is_active) {
        throw new Error('Selected membership plan is inactive.');
      }

      const todayIso = getTodayIsoDate();
      const isCurrentlyExpired = existing.expiry_date < todayIso;
      const newStartDate = isCurrentlyExpired ? todayIso : undefined;
      const baseDate = isCurrentlyExpired ? todayIso : existing.expiry_date;
      const newExpiryDate = addDaysToIsoDate(baseDate, plan.validity_days);
      const newHoursRemaining = isCurrentlyExpired
        ? plan.included_hours
        : existing.hours_remaining + plan.included_hours;

      await sql`
        UPDATE membership
        SET
          plan_id = ${plan.id},
          plan_name = ${plan.name},
          plan_price_npr = ${plan.price_npr},
          plan_included_hours = ${plan.included_hours},
          plan_validity_days = ${plan.validity_days},
          start_date = COALESCE(${newStartDate ?? null}::date, start_date),
          expiry_date = ${newExpiryDate}::date,
          hours_remaining = ${newHoursRemaining},
          payment_status = ${data.payment_status},
          updated_at = NOW()
        WHERE id = ${existing.id}
      `;

      await Promise.all([
        sql`
          INSERT INTO membership_payment (
            membership_id,
            plan_name,
            amount_npr,
            payment_method,
            payment_reference,
            kind,
            recorded_by
          )
          VALUES (
            ${existing.id},
            ${plan.name},
            ${plan.price_npr},
            ${data.payment_method},
            ${paymentRef},
            'renewal',
            ${user.email}
          )
        `,
        sql`
          INSERT INTO membership_hour_ledger (
            membership_id,
            delta_hours,
            balance_after,
            event_type,
            note,
            recorded_by
          )
          VALUES (
            ${existing.id},
            ${plan.included_hours},
            ${newHoursRemaining},
            'renewed',
            ${`Renewed with ${plan.name}`},
            ${user.email}
          )
        `,
      ]);

      await recordAuditLog(
        user.email,
        'membership.renewed',
        'membership',
        String(existing.id),
        `Renewed "${existing.member_name}" with "${plan.name}" (+${plan.included_hours}h -> ${newHoursRemaining}h, expires ${newExpiryDate})`,
      );

      const [updatedRows, paymentRows, ledgerRows] = await Promise.all([
        sql`
          SELECT
            id,
            member_name,
            contact_person,
            phone,
            plan_id,
            plan_name,
            plan_price_npr,
            plan_included_hours,
            plan_validity_days,
            start_date::text AS start_date,
            expiry_date::text AS expiry_date,
            hours_remaining,
            payment_status,
            created_at::text AS created_at,
            updated_at::text AS updated_at
          FROM membership
          WHERE id = ${existing.id}
          LIMIT 1
        `,
        sql`
          SELECT
            id,
            membership_id,
            plan_name,
            amount_npr,
            payment_method,
            payment_reference,
            kind,
            recorded_by,
            created_at::text AS created_at
          FROM membership_payment
          WHERE membership_id = ${existing.id}
          ORDER BY created_at DESC, id DESC
        `,
        sql`
          SELECT
            id,
            membership_id,
            booking_id,
            delta_hours,
            balance_after,
            event_type,
            note,
            recorded_by,
            created_at::text AS created_at
          FROM membership_hour_ledger
          WHERE membership_id = ${existing.id}
          ORDER BY created_at DESC, id DESC
        `,
      ]);

      return {
        membership: updatedRows[0] as MembershipRecord,
        payments: paymentRows as MembershipPaymentRecord[],
        ledger: ledgerRows as MembershipHourLedgerRecord[],
      };
    },
  );
