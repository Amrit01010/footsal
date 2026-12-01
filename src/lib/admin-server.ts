import { createServerFn } from '@tanstack/react-start';
import { getRequestHeaders } from '@tanstack/react-start/server';
import {
  HOURLY_RATE_NPR,
  formatHourRange,
  type BlockedSlotRecord,
  type BookingRecord,
  type BookingStatus,
  type CustomerSummary,
  type PaymentMethod,
  type PaymentStatus,
  type PricingConfig,
} from './booking-helpers';
import type { CreateBookingInput } from './booking-mutations.server';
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
  booking_count?: number;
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

async function getActiveCourtsWithBookingCounts(): Promise<CourtRecord[]> {
  const rows = await sql`
    SELECT
      c.id,
      c.position,
      c.name,
      c.hourly_rate,
      c.is_active,
      COALESCE(b.booking_count, 0)::int AS booking_count
    FROM court c
    LEFT JOIN (
      SELECT court_name, COUNT(*)::int AS booking_count
      FROM booking
      WHERE deleted_at IS NULL AND status != 'cancelled'
      GROUP BY court_name
    ) b ON b.court_name = c.name
    WHERE c.is_active = true
    ORDER BY c.position ASC
  `;
  return rows as CourtRecord[];
}

export const getCourtSettings = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await assertAdmin();
    const [{ pricing }, courts, notifRows] = await Promise.all([
      getPricingConfig(),
      getActiveCourtsWithBookingCounts(),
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

export const savePricingSettings = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      hourlyRate: number;
      peakHourlyRate: number;
      peakStartHour: number;
      peakEndHour: number;
    }) => input,
  )
  .handler(async ({ data }) => {
    const user = await assertAdmin();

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

    invalidateCache('pricing:', 'public:avail:');

    await recordAuditLog(
      user.email,
      'settings.pricing_updated',
      'club_settings',
      '1',
      `Updated pricing: base NPR ${nextHourlyRate}/hr, peak NPR ${nextPeakRate}/hr (${nextPeakStart}:00–${nextPeakEnd}:00)`,
    );

    const { pricing } = await getPricingConfig();
    return {
      hourlyRate: nextHourlyRate,
      pricing,
    };
  });

export const createCourt = createServerFn({ method: 'POST' })
  .validator((input: { name: string; hourlyRate: number | null }) => input)
  .handler(async ({ data }) => {
    const user = await assertAdmin();

    const cleanName = data.name.trim();
    if (!cleanName) {
      throw new Error('Court name is required.');
    }

    const cleanRate =
      typeof data.hourlyRate === 'number' && data.hourlyRate > 0
        ? Math.round(data.hourlyRate)
        : null;

    const allRows = (await sql`
      SELECT id, position, name, hourly_rate, is_active
      FROM court
      ORDER BY position ASC
    `) as CourtRecord[];

    const activeRows = allRows.filter((r) => r.is_active);
    if (activeRows.length >= 12) {
      throw new Error('Maximum 12 active courts allowed.');
    }

    if (
      activeRows.some(
        (r) => r.name.toLowerCase() === cleanName.toLowerCase(),
      )
    ) {
      throw new Error(`A court named "${cleanName}" already exists.`);
    }

    const maxActivePos = activeRows.reduce(
      (max, r) => Math.max(max, r.position),
      0,
    );
    let nextPosition = maxActivePos + 1;
    if (nextPosition > 12) {
      const usedPositions = new Set(activeRows.map((r) => r.position));
      const available = Array.from({ length: 12 }, (_, i) => i + 1).find(
        (pos) => !usedPositions.has(pos),
      );
      if (!available) {
        throw new Error('Maximum 12 active courts allowed.');
      }
      nextPosition = available;
    }

    const inserted = (await sql`
      INSERT INTO court (position, name, hourly_rate, is_active)
      VALUES (${nextPosition}, ${cleanName}, ${cleanRate}, true)
      ON CONFLICT (position)
      DO UPDATE SET
        name = EXCLUDED.name,
        hourly_rate = EXCLUDED.hourly_rate,
        is_active = true
      RETURNING id, position, name, hourly_rate, is_active
    `) as CourtRecord[];

    invalidateCache('pricing:', 'public:avail:');

    await recordAuditLog(
      user.email,
      'settings.court_created',
      'court',
      String(inserted[0]?.id ?? nextPosition),
      `Added court "${cleanName}"${cleanRate ? ` (NPR ${cleanRate}/hr)` : ''}`,
    );

    const [courts, { pricing }] = await Promise.all([
      getActiveCourtsWithBookingCounts(),
      getPricingConfig(),
    ]);

    return { courts, pricing };
  });

export const updateCourt = createServerFn({ method: 'POST' })
  .validator(
    (input: { id: number; name: string; hourlyRate: number | null }) => input,
  )
  .handler(async ({ data }) => {
    const user = await assertAdmin();

    const cleanName = data.name.trim();
    if (!cleanName) {
      throw new Error('Court name is required.');
    }

    const cleanRate =
      typeof data.hourlyRate === 'number' && data.hourlyRate > 0
        ? Math.round(data.hourlyRate)
        : null;

    const existingRows = (await sql`
      SELECT id, position, name, hourly_rate, is_active
      FROM court
      WHERE id = ${data.id} AND is_active = true
    `) as CourtRecord[];

    const existing = existingRows[0];
    if (!existing) {
      throw new Error('Court not found.');
    }

    const duplicateRows = (await sql`
      SELECT id
      FROM court
      WHERE is_active = true AND id != ${data.id} AND LOWER(name) = LOWER(${cleanName})
      LIMIT 1
    `) as { id: number }[];

    if (duplicateRows.length > 0) {
      throw new Error(`A court named "${cleanName}" already exists.`);
    }

    if (existing.name !== cleanName) {
      await sql`
        UPDATE booking
        SET court_name = ${cleanName}
        WHERE court_name = ${existing.name}
      `;
      await sql`
        UPDATE blocked_slot
        SET court_name = ${cleanName}
        WHERE court_name = ${existing.name}
      `;
    }

    await sql`
      UPDATE court
      SET name = ${cleanName}, hourly_rate = ${cleanRate}
      WHERE id = ${data.id}
    `;

    invalidateCache('pricing:', 'public:avail:');

    await recordAuditLog(
      user.email,
      'settings.court_updated',
      'court',
      String(data.id),
      `Updated court "${existing.name}" -> "${cleanName}"${cleanRate ? ` (NPR ${cleanRate}/hr)` : ' (default rate)'}`,
    );

    const [courts, { pricing }] = await Promise.all([
      getActiveCourtsWithBookingCounts(),
      getPricingConfig(),
    ]);

    return { courts, pricing };
  });

export const deleteCourt = createServerFn({ method: 'POST' })
  .validator((input: { id: number }) => input)
  .handler(async ({ data }) => {
    const user = await assertAdmin();

    const activeRows = (await sql`
      SELECT id, position, name, hourly_rate, is_active
      FROM court
      WHERE is_active = true
      ORDER BY position ASC
    `) as CourtRecord[];

    const target = activeRows.find((r) => r.id === data.id);
    if (!target) {
      throw new Error('Court not found.');
    }

    if (activeRows.length <= 1) {
      throw new Error('At least one active court is required.');
    }

    const bookingCountRows = (await sql`
      SELECT COUNT(*)::int AS total
      FROM booking
      WHERE court_name = ${target.name}
        AND deleted_at IS NULL
        AND status != 'cancelled'
    `) as { total: number }[];

    const activeBookings = bookingCountRows[0]?.total ?? 0;
    if (activeBookings > 0) {
      throw new Error(
        `Cannot delete "${target.name}" because it has ${activeBookings} active booking${activeBookings === 1 ? '' : 's'}.`,
      );
    }

    await sql`
      DELETE FROM court
      WHERE id = ${data.id}
    `;

    invalidateCache('pricing:', 'public:avail:');

    await recordAuditLog(
      user.email,
      'settings.court_deleted',
      'court',
      String(data.id),
      `Deleted court "${target.name}"`,
    );

    const [courts, { pricing }] = await Promise.all([
      getActiveCourtsWithBookingCounts(),
      getPricingConfig(),
    ]);

    return { courts, pricing };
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
            BOOL_OR(is_active = TRUE AND expiry_date >= ${todayIso}::date AND (hours_remaining - unpaid_hours) > 0) AS has_active_membership,
            MAX(CASE WHEN is_active = TRUE AND expiry_date >= ${todayIso}::date THEN GREATEST(0, hours_remaining - unpaid_hours) ELSE NULL END)::int AS membership_hours_remaining
          FROM membership
          WHERE phone != ''
            AND is_active = TRUE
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
        unpaid_hours,
        unpaid_amount_npr,
        unpaid_plan_name,
        unpaid_validity_days,
        unpaid_kind,
        is_active,
        payment_status,
        created_at::text AS created_at,
        updated_at::text AS updated_at
      FROM membership
      WHERE phone = ${phone}
        AND is_active = TRUE
        AND expiry_date >= ${todayIso}::date
      ORDER BY (hours_remaining - unpaid_hours) DESC, expiry_date ASC, id DESC
      LIMIT 1
    `;
    return (rows[0] as MembershipRecord | undefined) ?? null;
  });

export const createBooking = createServerFn({ method: 'POST' })
  .validator((input: CreateBookingInput) => input)
  .handler(async ({ data }) => {
    const user = await assertAdmin();
    const { createBookingCore } = await import('./booking-mutations.server');
    return createBookingCore(user, data);
  });

export const updateBookingStatus = createServerFn({ method: 'POST' })
  .validator((input: { id: number; status: BookingStatus }) => input)
  .handler(async ({ data }) => {
    const user = await assertAdmin();
    const { updateBookingStatusCore } = await import(
      './booking-mutations.server'
    );
    return updateBookingStatusCore(user, data);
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
    const { updateBookingPaymentCore } = await import(
      './booking-mutations.server'
    );
    return updateBookingPaymentCore(user, data);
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
    const { deleteBookingCore } = await import('./booking-mutations.server');
    return deleteBookingCore(user, data);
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
    const { restoreBookingCore } = await import('./booking-mutations.server');
    return restoreBookingCore(user, data);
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
        unpaid_hours,
        unpaid_amount_npr,
        unpaid_plan_name,
        unpaid_validity_days,
        unpaid_kind,
        is_active,
        payment_status,
        created_at::text AS created_at,
        updated_at::text AS updated_at
      FROM membership
      ORDER BY is_active DESC, expiry_date DESC, id DESC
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
            unpaid_hours,
            unpaid_amount_npr,
            unpaid_plan_name,
            unpaid_validity_days,
            unpaid_kind,
            is_active,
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
    const { createMembershipCore } = await import(
      './membership-mutations.server'
    );
    return createMembershipCore(user, data);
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
      const { renewMembershipCore } = await import(
        './membership-mutations.server'
      );
      return renewMembershipCore(user, data);
    },
  );

export const markMembershipPaid = createServerFn({ method: 'POST' })
  .validator(
    (input: {
      membership_id: number;
      payment_method: MembershipPaymentMethod;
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
      const { markMembershipPaidCore } = await import(
        './membership-mutations.server'
      );
      return markMembershipPaidCore(user, data);
    },
  );

export const cancelUnpaidMembership = createServerFn({ method: 'POST' })
  .validator((input: { membership_id: number }) => input)
  .handler(
    async ({
      data,
    }): Promise<{
      membership: MembershipRecord;
      payments: MembershipPaymentRecord[];
      ledger: MembershipHourLedgerRecord[];
    }> => {
      const user = await assertAdmin();
      const { cancelUnpaidMembershipCore } = await import(
        './membership-mutations.server'
      );
      return cancelUnpaidMembershipCore(user, data);
    },
  );
