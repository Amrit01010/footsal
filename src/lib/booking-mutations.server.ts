import {
  HOURLY_RATE_NPR,
  addDaysToIsoDate,
  calculateBookingPrice,
  formatHourRange,
  validatePaymentReference,
  type BookingRecord,
  type BookingStatus,
  type PaymentMethod,
  type PaymentStatus,
  type PricingConfig,
} from './booking-helpers';
import { getOrSetCache, invalidateCache } from './cache';
import { sql, withTransaction } from './db';
import { getTodayIsoDate } from './membership-helpers';

export interface ServerCourtRecord {
  id: number;
  position: number;
  name: string;
  hourly_rate: number | null;
  is_active: boolean;
}

export interface CreateBookingInput {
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
}

export async function getPricingConfig(): Promise<{
  courts: ServerCourtRecord[];
  pricing: PricingConfig;
}> {
  return getOrSetCache('pricing:admin', 60_000, async () => {
    const [courtRows, settingsRows] = await Promise.all([
      sql`
        SELECT id, position, name, hourly_rate, is_active
        FROM court
        WHERE is_active = true
        ORDER BY position ASC
      ` as unknown as Promise<ServerCourtRecord[]>,
      sql`
        SELECT hourly_rate, peak_hourly_rate, peak_start_hour, peak_end_hour
        FROM club_settings
        WHERE id = 1
      ` as unknown as Promise<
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

export async function recordAuditLog(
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

export async function dispatchReminderWebhook(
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

export async function createBookingCore(
  user: { email: string },
  data: CreateBookingInput,
): Promise<BookingRecord> {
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

  const todayIso = getTodayIsoDate();
  const hoursPerBooking = Math.max(1, data.end_hour - data.start_hour);
  const totalMembershipHours = useMembership ? hoursPerBooking : 0;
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

  const firstCreated = await withTransaction(async (client) => {
    for (const targetDate of targetDates) {
      if (targetDate < todayIso) {
        throw new Error('Cannot book a past date.');
      }
      const conflict = await client.query(
        `
          SELECT id
          FROM booking
          WHERE court_name = $1
            AND booking_date = $2::date
            AND deleted_at IS NULL
            AND status != 'cancelled'
            AND start_hour < $3
            AND end_hour > $4
          LIMIT 1
        `,
        [data.court_name, targetDate, data.end_hour, data.start_hour],
      );
      if (conflict.rows.length > 0) {
        throw new Error(
          `Slot is already booked on ${targetDate} for ${data.court_name}.`,
        );
      }

      const blocked = await client.query<{ reason: string }>(
        `
          SELECT reason
          FROM blocked_slot
          WHERE court_name = $1
            AND block_date = $2::date
            AND start_hour < $3
            AND end_hour > $4
          LIMIT 1
        `,
        [data.court_name, targetDate, data.end_hour, data.start_hour],
      );
      if (blocked.rows.length > 0) {
        throw new Error(
          `${data.court_name} is blocked on ${targetDate} (${blocked.rows[0].reason}).`,
        );
      }
    }

    let currentBalance = 0;
    if (useMembership && data.membership_id) {
      const memberRes = await client.query<{
        id: number;
        expiry_date: string;
        hours_remaining: number;
        unpaid_hours: number;
        is_active: boolean;
      }>(
        `
          SELECT
            id,
            expiry_date::text AS expiry_date,
            hours_remaining,
            unpaid_hours,
            is_active
          FROM membership
          WHERE id = $1
          FOR UPDATE
        `,
        [data.membership_id],
      );
      const member = memberRes.rows[0];
      if (!member) {
        throw new Error('Selected membership was not found.');
      }
      if (!member.is_active) {
        throw new Error('Membership is inactive and cannot be used.');
      }
      const maxTargetDate = targetDates[targetDates.length - 1] ?? todayIso;
      if (member.expiry_date < todayIso || member.expiry_date < maxTargetDate) {
        throw new Error(
          `Membership expires on ${member.expiry_date} and cannot cover bookings after that date.`,
        );
      }
      const paidHoursRemaining = Math.max(
        0,
        member.hours_remaining - member.unpaid_hours,
      );
      const totalNeeded = hoursPerBooking * targetDates.length;
      if (member.unpaid_hours > 0 && paidHoursRemaining <= 0) {
        throw new Error('Membership is unpaid and cannot use hours.');
      }
      if (paidHoursRemaining < totalNeeded) {
        throw new Error(
          `Not enough paid membership hours remaining (needs ${totalNeeded} hrs for ${targetDates.length} booking${targetDates.length > 1 ? 's' : ''}, ${paidHoursRemaining} paid hrs left).`,
        );
      }
      currentBalance = member.hours_remaining;
    }

    let head: BookingRecord | null = null;
    const confirmedAt =
      data.status === 'confirmed' ? new Date().toISOString() : null;

    for (const targetDate of targetDates) {
      const insertRes = await client.query<BookingRecord>(
        `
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
            $1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16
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
        `,
        [
          data.court_name,
          data.customer_name,
          data.customer_phone,
          targetDate,
          data.start_hour,
          data.end_hour,
          data.status,
          effectivePaymentStatus,
          effectivePaymentMethod,
          trimmedReference,
          total,
          paid,
          seriesId,
          useMembership ? (data.membership_id ?? null) : null,
          totalMembershipHours,
          confirmedAt,
        ],
      );
      const createdRow = insertRes.rows[0];

      if (
        useMembership &&
        data.membership_id &&
        createdRow.status === 'confirmed'
      ) {
        currentBalance -= hoursPerBooking;
        if (currentBalance < 0) {
          throw new Error('Not enough membership hours remaining.');
        }
        await client.query(
          `
            UPDATE membership
            SET hours_remaining = $1, updated_at = NOW()
            WHERE id = $2
          `,
          [currentBalance, data.membership_id],
        );
        await client.query(
          `
            INSERT INTO membership_hour_ledger (
              membership_id,
              booking_id,
              delta_hours,
              balance_after,
              event_type,
              note,
              recorded_by
            )
            VALUES ($1, $2, $3, $4, 'used', $5, $6)
          `,
          [
            data.membership_id,
            createdRow.id,
            -hoursPerBooking,
            currentBalance,
            `${data.court_name} on ${createdRow.booking_date} (${formatHourRange(data.start_hour, data.end_hour)})`,
            user.email,
          ],
        );
      }

      if (!head) {
        head = createdRow;
      }
    }

    return head;
  });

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
}

export async function updateBookingStatusCore(
  user: { email: string },
  data: { id: number; status: BookingStatus },
) {
  const todayIso = getTodayIsoDate();

  const rows =
    data.status === 'confirmed'
      ? await sql`
          WITH target AS (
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
            WHERE id = ${data.id}
              AND deleted_at IS NULL
              AND status != 'confirmed'
            FOR UPDATE
          ),
          deduct AS (
            UPDATE membership m
            SET
              hours_remaining = m.hours_remaining - t.membership_hours_used,
              updated_at = NOW()
            FROM target t
            WHERE t.membership_id IS NOT NULL
              AND t.membership_hours_used > 0
              AND m.id = t.membership_id
              AND m.is_active = TRUE
              AND m.expiry_date >= ${todayIso}::date
              AND m.expiry_date >= t.booking_date::date
              AND (m.hours_remaining - m.unpaid_hours) >= t.membership_hours_used
            RETURNING
              m.id AS membership_id,
              m.hours_remaining AS balance_after,
              t.id AS booking_id,
              t.membership_hours_used AS hours,
              t.court_name,
              t.booking_date,
              t.start_hour,
              t.end_hour
          ),
          ledger AS (
            INSERT INTO membership_hour_ledger (
              membership_id,
              booking_id,
              delta_hours,
              balance_after,
              event_type,
              note,
              recorded_by
            )
            SELECT
              d.membership_id,
              d.booking_id,
              -d.hours,
              d.balance_after,
              'used',
              'Confirmed ' || d.court_name || ' on ' || d.booking_date || ' (' || d.start_hour || '-' || d.end_hour || ')',
              ${user.email}
            FROM deduct d
          ),
          updated AS (
            UPDATE booking b
            SET
              status = 'confirmed',
              confirmed_reminder_sent_at = COALESCE(b.confirmed_reminder_sent_at, NOW())
            FROM target t
            WHERE b.id = t.id
              AND (
                t.membership_id IS NULL
                OR t.membership_hours_used = 0
                OR EXISTS (SELECT 1 FROM deduct)
              )
            RETURNING
              b.id,
              b.court_name,
              b.customer_name,
              b.customer_phone,
              b.booking_date::text AS booking_date,
              b.start_hour,
              b.end_hour,
              b.status,
              b.payment_status,
              b.payment_method,
              b.payment_reference,
              b.amount_total,
              b.amount_paid,
              b.payment_remark,
              b.series_id,
              b.membership_id,
              b.membership_hours_used,
              b.confirmed_reminder_sent_at::text AS confirmed_reminder_sent_at,
              b.pregame_reminder_sent_at::text AS pregame_reminder_sent_at
          )
          SELECT * FROM updated
        `
      : await sql`
          WITH target AS (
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
            WHERE id = ${data.id}
              AND deleted_at IS NULL
              AND status != ${data.status}
            FOR UPDATE
          ),
          refund AS (
            UPDATE membership m
            SET
              hours_remaining = m.hours_remaining + t.membership_hours_used,
              updated_at = NOW()
            FROM target t
            WHERE t.status = 'confirmed'
              AND t.membership_id IS NOT NULL
              AND t.membership_hours_used > 0
              AND m.id = t.membership_id
            RETURNING
              m.id AS membership_id,
              m.hours_remaining AS balance_after,
              t.id AS booking_id,
              t.membership_hours_used AS hours,
              t.court_name,
              t.booking_date,
              t.start_hour,
              t.end_hour
          ),
          ledger AS (
            INSERT INTO membership_hour_ledger (
              membership_id,
              booking_id,
              delta_hours,
              balance_after,
              event_type,
              note,
              recorded_by
            )
            SELECT
              r.membership_id,
              r.booking_id,
              r.hours,
              r.balance_after,
              'returned',
              'Returned (' || ${data.status} || '): ' || r.court_name || ' on ' || r.booking_date || ' (' || r.start_hour || '-' || r.end_hour || ')',
              ${user.email}
            FROM refund r
          ),
          updated AS (
            UPDATE booking b
            SET status = ${data.status}
            FROM target t
            WHERE b.id = t.id
            RETURNING
              b.id,
              b.court_name,
              b.customer_name,
              b.customer_phone,
              b.booking_date::text AS booking_date,
              b.start_hour,
              b.end_hour,
              b.status,
              b.payment_status,
              b.payment_method,
              b.payment_reference,
              b.amount_total,
              b.amount_paid,
              b.payment_remark,
              b.series_id,
              b.membership_id,
              b.membership_hours_used,
              b.confirmed_reminder_sent_at::text AS confirmed_reminder_sent_at,
              b.pregame_reminder_sent_at::text AS pregame_reminder_sent_at
          )
          SELECT * FROM updated
        `;

  const updated = rows[0] as BookingRecord | undefined;
  if (!updated) {
    const checkRows = (await sql`
      SELECT
        b.status,
        b.booking_date::text AS booking_date,
        b.membership_id,
        b.membership_hours_used,
        m.is_active,
        m.expiry_date::text AS expiry_date,
        m.hours_remaining,
        m.unpaid_hours
      FROM booking b
      LEFT JOIN membership m ON m.id = b.membership_id
      WHERE b.id = ${data.id} AND b.deleted_at IS NULL
      LIMIT 1
    `) as {
      status: BookingStatus;
      booking_date: string;
      membership_id: number | null;
      membership_hours_used: number;
      is_active: boolean | null;
      expiry_date: string | null;
      hours_remaining: number | null;
      unpaid_hours: number | null;
    }[];
    const current = checkRows[0];
    if (!current) {
      throw new Error('Booking not found.');
    }
    if (current.status === data.status) {
      throw new Error(`Booking is already ${data.status}.`);
    }
    if (
      data.status === 'confirmed' &&
      current.membership_id &&
      current.membership_hours_used > 0
    ) {
      if (!current.expiry_date) {
        throw new Error('Linked membership was not found.');
      }
      if (!current.is_active) {
        throw new Error('Membership is inactive and cannot be used.');
      }
      if (
        current.expiry_date < todayIso ||
        current.expiry_date < current.booking_date
      ) {
        throw new Error(
          `Membership expired on ${current.expiry_date} and cannot be used.`,
        );
      }
      const paidLeft = Math.max(
        0,
        (current.hours_remaining ?? 0) - (current.unpaid_hours ?? 0),
      );
      if ((current.unpaid_hours ?? 0) > 0 && paidLeft <= 0) {
        throw new Error('Membership is unpaid and cannot use hours.');
      }
      if (paidLeft < current.membership_hours_used) {
        throw new Error(
          `Not enough membership hours remaining (needs ${current.membership_hours_used} hrs, ${paidLeft} hrs left).`,
        );
      }
    }
    throw new Error('Could not update booking status.');
  }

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

  return updated;
}

export async function deleteBookingCore(
  user: { email: string },
  data: { id: number; remark?: string },
) {
  const trimmedRemark = data.remark?.trim() ?? '';
  const rows = await sql`
    WITH target AS (
      SELECT
        id,
        status,
        court_name,
        customer_name,
        booking_date::text AS booking_date,
        start_hour,
        end_hour,
        membership_id,
        membership_hours_used
      FROM booking
      WHERE id = ${data.id} AND deleted_at IS NULL
      FOR UPDATE
    ),
    refund AS (
      UPDATE membership m
      SET
        hours_remaining = m.hours_remaining + t.membership_hours_used,
        updated_at = NOW()
      FROM target t
      WHERE t.status = 'confirmed'
        AND t.membership_id IS NOT NULL
        AND t.membership_hours_used > 0
        AND m.id = t.membership_id
      RETURNING
        m.id AS membership_id,
        m.hours_remaining AS balance_after,
        t.id AS booking_id,
        t.membership_hours_used AS hours,
        t.court_name,
        t.booking_date,
        t.start_hour,
        t.end_hour
    ),
    ledger AS (
      INSERT INTO membership_hour_ledger (
        membership_id,
        booking_id,
        delta_hours,
        balance_after,
        event_type,
        note,
        recorded_by
      )
      SELECT
        r.membership_id,
        r.booking_id,
        r.hours,
        r.balance_after,
        'returned',
        'Returned (moved to trash): ' || r.court_name || ' on ' || r.booking_date || ' (' || r.start_hour || '-' || r.end_hour || ')',
        ${user.email}
      FROM refund r
    ),
    deleted AS (
      UPDATE booking b
      SET
        deleted_at = NOW(),
        deleted_by = ${user.email},
        payment_remark = COALESCE(NULLIF(${trimmedRemark}, ''), b.payment_remark)
      FROM target t
      WHERE b.id = t.id
      RETURNING
        b.id,
        b.court_name,
        b.customer_name,
        b.booking_date::text AS booking_date
    )
    SELECT * FROM deleted
  `;
  const deleted = rows[0] as
    | {
        id: number;
        court_name: string;
        customer_name: string;
        booking_date: string;
      }
    | undefined;

  if (!deleted) {
    throw new Error('Booking not found or already deleted.');
  }

  await recordAuditLog(
    user.email,
    'booking.soft_deleted',
    'booking',
    String(deleted.id),
    `Moved booking for ${deleted.customer_name} (${deleted.court_name}, ${deleted.booking_date}) to Trash${trimmedRemark ? ` (${trimmedRemark})` : ''}`,
  );

  return { deletedId: data.id };
}

export async function restoreBookingCore(
  user: { email: string },
  data: { id: number },
) {
  const todayIso = getTodayIsoDate();

  const rows = await sql`
    WITH target AS (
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
      FOR UPDATE
    ),
    deduct AS (
      UPDATE membership m
      SET
        hours_remaining = m.hours_remaining - t.membership_hours_used,
        updated_at = NOW()
      FROM target t
      WHERE t.status = 'confirmed'
        AND t.membership_id IS NOT NULL
        AND t.membership_hours_used > 0
        AND m.id = t.membership_id
        AND m.is_active = TRUE
        AND m.expiry_date >= ${todayIso}::date
        AND m.expiry_date >= t.booking_date::date
        AND (m.hours_remaining - m.unpaid_hours) >= t.membership_hours_used
      RETURNING
        m.id AS membership_id,
        m.hours_remaining AS balance_after,
        t.id AS booking_id,
        t.membership_hours_used AS hours,
        t.court_name,
        t.booking_date,
        t.start_hour,
        t.end_hour
    ),
    ledger AS (
      INSERT INTO membership_hour_ledger (
        membership_id,
        booking_id,
        delta_hours,
        balance_after,
        event_type,
        note,
        recorded_by
      )
      SELECT
        d.membership_id,
        d.booking_id,
        -d.hours,
        d.balance_after,
        'used',
        'Restored ' || d.court_name || ' on ' || d.booking_date || ' (' || d.start_hour || '-' || d.end_hour || ')',
        ${user.email}
      FROM deduct d
    ),
    restored AS (
      UPDATE booking b
      SET deleted_at = NULL, deleted_by = NULL
      FROM target t
      WHERE b.id = t.id
        AND (
          t.status != 'confirmed'
          OR t.membership_id IS NULL
          OR t.membership_hours_used = 0
          OR EXISTS (SELECT 1 FROM deduct)
        )
      RETURNING
        b.id,
        b.court_name,
        b.customer_name,
        b.customer_phone,
        b.booking_date::text AS booking_date,
        b.start_hour,
        b.end_hour,
        b.status,
        b.payment_status,
        b.payment_method,
        b.payment_reference,
        b.amount_total,
        b.amount_paid,
        b.membership_id,
        b.membership_hours_used
    )
    SELECT * FROM restored
  `;

  const restored = rows[0] as BookingRecord | undefined;
  if (!restored) {
    const checkRows = (await sql`
      SELECT
        b.status,
        b.deleted_at,
        b.booking_date::text AS booking_date,
        b.membership_id,
        b.membership_hours_used,
        m.is_active,
        m.expiry_date::text AS expiry_date,
        m.hours_remaining,
        m.unpaid_hours
      FROM booking b
      LEFT JOIN membership m ON m.id = b.membership_id
      WHERE b.id = ${data.id}
      LIMIT 1
    `) as {
      status: BookingStatus;
      deleted_at: string | null;
      booking_date: string;
      membership_id: number | null;
      membership_hours_used: number;
      is_active: boolean | null;
      expiry_date: string | null;
      hours_remaining: number | null;
      unpaid_hours: number | null;
    }[];
    const current = checkRows[0];
    if (!current || current.deleted_at === null) {
      throw new Error('Booking not found in Trash or already restored.');
    }
    if (
      current.status === 'confirmed' &&
      current.membership_id &&
      current.membership_hours_used > 0
    ) {
      if (!current.expiry_date) {
        throw new Error('Linked membership was not found.');
      }
      if (!current.is_active) {
        throw new Error('Membership is inactive and cannot be restored.');
      }
      if (
        current.expiry_date < todayIso ||
        current.expiry_date < current.booking_date
      ) {
        throw new Error(
          `Membership expired on ${current.expiry_date} and cannot be restored.`,
        );
      }
      const paidLeft = Math.max(
        0,
        (current.hours_remaining ?? 0) - (current.unpaid_hours ?? 0),
      );
      if ((current.unpaid_hours ?? 0) > 0 && paidLeft <= 0) {
        throw new Error('Membership is unpaid and cannot use hours.');
      }
      if (paidLeft < current.membership_hours_used) {
        throw new Error(
          `Not enough membership hours remaining to restore (needs ${current.membership_hours_used} hrs, ${paidLeft} hrs left).`,
        );
      }
    }
    throw new Error('Could not restore booking.');
  }

  await recordAuditLog(
    user.email,
    'booking.restored',
    'booking',
    String(restored.id),
    `Restored booking for ${restored.customer_name} (${restored.court_name}, ${restored.booking_date})`,
  );

  return { restored };
}

/** Update money payment fields for a non-membership booking. */
export async function updateBookingPaymentCore(
  user: { email: string },
  data: {
    id: number;
    payment_status: PaymentStatus;
    payment_method: PaymentMethod;
    payment_reference?: string;
    amount_paid: number;
    remark?: string;
  },
): Promise<BookingRecord> {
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
  const trimmedRemark = data.remark?.trim() ?? '';

  const updated = await withTransaction(async (tx) => {
    const existingRes = await tx.query<{
      amount_total: number;
      payment_status: PaymentStatus;
      payment_method: PaymentMethod;
      membership_id: number | null;
      membership_hours_used: number | null;
    }>(
      `
        SELECT
          amount_total,
          payment_status,
          payment_method,
          membership_id,
          membership_hours_used
        FROM booking
        WHERE id = $1 AND deleted_at IS NULL
        FOR UPDATE
      `,
      [data.id],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new Error('Booking not found.');
    }
    if (
      existing.membership_id !== null ||
      (existing.membership_hours_used ?? 0) > 0
    ) {
      throw new Error('Covered by membership: money payment cannot be edited.');
    }

    if (
      existing.payment_status === 'paid' &&
      (data.payment_status !== 'paid' ||
        data.payment_method !== existing.payment_method) &&
      !trimmedRemark
    ) {
      throw new Error(
        'A remark is required when reverting or changing a paid booking.',
      );
    }

    const total = existing.amount_total ?? HOURLY_RATE_NPR;
    const nextPaid =
      data.payment_status === 'paid'
        ? total
        : data.payment_status === 'unpaid'
          ? 0
          : Math.min(total, Math.max(0, Math.round(data.amount_paid)));

    const updateRes = await tx.query<BookingRecord>(
      `
        UPDATE booking
        SET
          payment_status = $1,
          payment_method = $2,
          payment_reference = $3,
          amount_paid = $4,
          payment_remark = $5
        WHERE id = $6
          AND deleted_at IS NULL
          AND membership_id IS NULL
          AND COALESCE(membership_hours_used, 0) = 0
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
          pregame_reminder_sent_at::text AS pregame_reminder_sent_at,
          membership_id,
          membership_hours_used
      `,
      [
        data.payment_status,
        data.payment_method,
        trimmedReference,
        nextPaid,
        trimmedRemark || null,
        data.id,
      ],
    );

    const row = updateRes.rows[0];
    if (!row) {
      throw new Error('Could not update booking payment.');
    }
    return row;
  });

  await recordAuditLog(
    user.email,
    'booking.payment_updated',
    'booking',
    String(updated.id),
    `${updated.customer_name}: ${updated.payment_status} via ${updated.payment_method} (NPR ${updated.amount_paid}/${updated.amount_total})${trimmedRemark ? ` — Remark: ${trimmedRemark}` : ''}`,
  );

  return updated;
}
