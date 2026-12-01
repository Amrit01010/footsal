import { addDaysToIsoDate, validatePaymentReference } from './booking-helpers';
import { recordAuditLog } from './booking-mutations.server';
import { withTransaction } from './db';
import {
  getTodayIsoDate,
  normalizeMembershipPhone,
  type MembershipHourLedgerRecord,
  type MembershipPaymentKind,
  type MembershipPaymentMethod,
  type MembershipPaymentRecord,
  type MembershipPaymentStatus,
  type MembershipPlanRecord,
  type MembershipRecord,
} from './membership-helpers';

const MEMBERSHIP_SELECT_COLS = `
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
`;

function validateMembershipPaymentInput(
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

export async function createMembershipCore(
  user: { email: string },
  data: {
    member_name: string;
    contact_person: string;
    phone: string;
    plan_id: number;
    start_date: string;
    payment_method: MembershipPaymentMethod;
    payment_status: MembershipPaymentStatus;
    payment_reference?: string;
  },
): Promise<MembershipRecord> {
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
  const paymentRef = validateMembershipPaymentInput(
    data.payment_method,
    data.payment_status,
    data.payment_reference,
  );

  const created = await withTransaction(async (client) => {
    const planRes = await client.query<MembershipPlanRecord>(
      `
        SELECT id, name, price_npr, included_hours, validity_days, is_active
        FROM membership_plan
        WHERE id = $1
        LIMIT 1
      `,
      [data.plan_id],
    );
    const plan = planRes.rows[0];
    if (!plan) {
      throw new Error('Selected membership plan was not found.');
    }
    if (!plan.is_active) {
      throw new Error('Selected membership plan is inactive.');
    }

    const expiryDate = addDaysToIsoDate(data.start_date, plan.validity_days);
    const isPaid = data.payment_status === 'paid';

    const insertRes = await client.query<MembershipRecord>(
      `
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
          unpaid_hours,
          unpaid_amount_npr,
          unpaid_plan_name,
          unpaid_validity_days,
          unpaid_kind,
          is_active,
          payment_status
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10::date,
          $11, $12, $13, $14, $15, $16, TRUE, $17
        )
        RETURNING ${MEMBERSHIP_SELECT_COLS}
      `,
      [
        memberName,
        contactPerson,
        phone,
        plan.id,
        plan.name,
        plan.price_npr,
        plan.included_hours,
        plan.validity_days,
        data.start_date,
        expiryDate,
        plan.included_hours,
        isPaid ? 0 : plan.included_hours,
        isPaid ? 0 : plan.price_npr,
        isPaid ? null : plan.name,
        isPaid ? null : plan.validity_days,
        isPaid ? null : 'initial',
        data.payment_status,
      ],
    );
    const member = insertRes.rows[0];

    if (isPaid) {
      await client.query(
        `
          INSERT INTO membership_payment (
            membership_id,
            plan_name,
            amount_npr,
            payment_method,
            payment_reference,
            kind,
            recorded_by
          )
          VALUES ($1, $2, $3, $4, $5, 'initial', $6)
        `,
        [
          member.id,
          plan.name,
          plan.price_npr,
          data.payment_method,
          paymentRef,
          user.email,
        ],
      );
    }

    await client.query(
      `
        INSERT INTO membership_hour_ledger (
          membership_id,
          delta_hours,
          balance_after,
          event_type,
          note,
          recorded_by
        )
        VALUES ($1, $2, $3, 'added', $4, $5)
      `,
      [
        member.id,
        plan.included_hours,
        plan.included_hours,
        isPaid
          ? `Initial plan: ${plan.name}`
          : `Unpaid initial plan: ${plan.name}`,
        user.email,
      ],
    );

    return member;
  });

  await recordAuditLog(
    user.email,
    'membership.created',
    'membership',
    String(created.id),
    `Added member "${created.member_name}" (${created.phone}) on "${created.plan_name}" (${created.plan_included_hours}h, ${data.payment_method}/${data.payment_status})`,
  );

  return created;
}

export async function renewMembershipCore(
  user: { email: string },
  data: {
    membership_id: number;
    plan_id: number;
    payment_method: MembershipPaymentMethod;
    payment_status: MembershipPaymentStatus;
    payment_reference?: string;
  },
): Promise<{
  membership: MembershipRecord;
  payments: MembershipPaymentRecord[];
  ledger: MembershipHourLedgerRecord[];
}> {
  if (data.payment_status !== 'paid' && data.payment_status !== 'unpaid') {
    throw new Error('Invalid payment status.');
  }
  const paymentRef = validateMembershipPaymentInput(
    data.payment_method,
    data.payment_status,
    data.payment_reference,
  );
  const todayIso = getTodayIsoDate();

  const result = await withTransaction(async (client) => {
    const memberRes = await client.query<MembershipRecord>(
      `
        SELECT ${MEMBERSHIP_SELECT_COLS}
        FROM membership
        WHERE id = $1
        FOR UPDATE
      `,
      [data.membership_id],
    );
    const existing = memberRes.rows[0];
    if (!existing) {
      throw new Error('Membership not found.');
    }
    if (!existing.is_active) {
      throw new Error('Inactive memberships cannot be renewed.');
    }
    if (existing.payment_status === 'unpaid' || existing.unpaid_hours > 0) {
      throw new Error(
        'Cannot renew while membership has an unpaid balance. Mark as paid or cancel unpaid first.',
      );
    }

    const planRes = await client.query<MembershipPlanRecord>(
      `
        SELECT id, name, price_npr, included_hours, validity_days, is_active
        FROM membership_plan
        WHERE id = $1
        LIMIT 1
      `,
      [data.plan_id],
    );
    const plan = planRes.rows[0];
    if (!plan) {
      throw new Error('Selected membership plan was not found.');
    }
    if (!plan.is_active) {
      throw new Error('Selected membership plan is inactive.');
    }

    const isCurrentlyExpired = existing.expiry_date < todayIso;
    const isPaid = data.payment_status === 'paid';

    let newStartDate = existing.start_date;
    let newExpiryDate = existing.expiry_date;
    let newHoursRemaining = existing.hours_remaining;

    if (isPaid) {
      if (isCurrentlyExpired && existing.hours_remaining > 0) {
        await client.query(
          `
            INSERT INTO membership_hour_ledger (
              membership_id,
              delta_hours,
              balance_after,
              event_type,
              note,
              recorded_by
            )
            VALUES ($1, $2, 0, 'expired', $3, $4)
          `,
          [
            existing.id,
            -existing.hours_remaining,
            `Expired leftover hours removed on renewal (${existing.expiry_date})`,
            user.email,
          ],
        );
        newHoursRemaining = 0;
      }

      if (isCurrentlyExpired) {
        newStartDate = todayIso;
        newExpiryDate = addDaysToIsoDate(todayIso, plan.validity_days);
        newHoursRemaining = plan.included_hours;
      } else {
        newExpiryDate = addDaysToIsoDate(
          existing.expiry_date,
          plan.validity_days,
        );
        newHoursRemaining = existing.hours_remaining + plan.included_hours;
      }
    } else {
      // Unpaid renewal must NOT extend expiry_date of already-paid hours.
      newHoursRemaining = existing.hours_remaining + plan.included_hours;
    }

    const updatedRes = await client.query<MembershipRecord>(
      `
        UPDATE membership
        SET
          plan_id = $2,
          plan_name = $3,
          plan_price_npr = $4,
          plan_included_hours = $5,
          plan_validity_days = $6,
          start_date = $7::date,
          expiry_date = $8::date,
          hours_remaining = $9,
          unpaid_hours = $10,
          unpaid_amount_npr = $11,
          unpaid_plan_name = $12,
          unpaid_validity_days = $13,
          unpaid_kind = $14,
          payment_status = $15,
          updated_at = NOW()
        WHERE id = $1
        RETURNING ${MEMBERSHIP_SELECT_COLS}
      `,
      [
        existing.id,
        plan.id,
        plan.name,
        plan.price_npr,
        plan.included_hours,
        plan.validity_days,
        newStartDate,
        newExpiryDate,
        newHoursRemaining,
        isPaid ? 0 : plan.included_hours,
        isPaid ? 0 : plan.price_npr,
        isPaid ? null : plan.name,
        isPaid ? null : plan.validity_days,
        isPaid ? null : 'renewal',
        data.payment_status,
      ],
    );

    if (isPaid) {
      await client.query(
        `
          INSERT INTO membership_payment (
            membership_id,
            plan_name,
            amount_npr,
            payment_method,
            payment_reference,
            kind,
            recorded_by
          )
          VALUES ($1, $2, $3, $4, $5, 'renewal', $6)
        `,
        [
          existing.id,
          plan.name,
          plan.price_npr,
          data.payment_method,
          paymentRef,
          user.email,
        ],
      );
    }

    await client.query(
      `
        INSERT INTO membership_hour_ledger (
          membership_id,
          delta_hours,
          balance_after,
          event_type,
          note,
          recorded_by
        )
        VALUES ($1, $2, $3, 'renewed', $4, $5)
      `,
      [
        existing.id,
        plan.included_hours,
        newHoursRemaining,
        isPaid
          ? `Renewed with ${plan.name}`
          : `Unpaid renewal pending: ${plan.name}`,
        user.email,
      ],
    );

    const [payRes, ledgerRes] = await Promise.all([
      client.query<MembershipPaymentRecord>(
        `
          SELECT id, membership_id, plan_name, amount_npr, payment_method, payment_reference, kind, recorded_by, created_at::text AS created_at
          FROM membership_payment
          WHERE membership_id = $1
          ORDER BY created_at DESC, id DESC
        `,
        [existing.id],
      ),
      client.query<MembershipHourLedgerRecord>(
        `
          SELECT id, membership_id, booking_id, delta_hours, balance_after, event_type, note, recorded_by, created_at::text AS created_at
          FROM membership_hour_ledger
          WHERE membership_id = $1
          ORDER BY created_at DESC, id DESC
        `,
        [existing.id],
      ),
    ]);

    return {
      membership: updatedRes.rows[0],
      payments: payRes.rows,
      ledger: ledgerRes.rows,
    };
  });

  await recordAuditLog(
    user.email,
    'membership.renewed',
    'membership',
    String(result.membership.id),
    `Renewed "${result.membership.member_name}" with "${result.membership.plan_name}" (${data.payment_status}, hours=${result.membership.hours_remaining}, expires ${result.membership.expiry_date})`,
  );

  return result;
}

export async function markMembershipPaidCore(
  user: { email: string },
  data: {
    membership_id: number;
    payment_method: MembershipPaymentMethod;
    payment_reference?: string;
  },
): Promise<{
  membership: MembershipRecord;
  payments: MembershipPaymentRecord[];
  ledger: MembershipHourLedgerRecord[];
}> {
  const paymentRef = validateMembershipPaymentInput(
    data.payment_method,
    'paid',
    data.payment_reference,
  );
  const todayIso = getTodayIsoDate();

  const result = await withTransaction(async (client) => {
    const memberRes = await client.query<MembershipRecord>(
      `
        SELECT ${MEMBERSHIP_SELECT_COLS}
        FROM membership
        WHERE id = $1
        FOR UPDATE
      `,
      [data.membership_id],
    );
    const existing = memberRes.rows[0];
    if (!existing) {
      throw new Error('Membership not found.');
    }
    if (!existing.is_active) {
      throw new Error('Inactive memberships cannot be marked as paid.');
    }
    if (existing.payment_status !== 'unpaid') {
      throw new Error('Membership is already paid.');
    }

    const kind: MembershipPaymentKind = existing.unpaid_kind ?? 'initial';
    const snapPlanName = existing.unpaid_plan_name ?? existing.plan_name;
    const snapAmount =
      existing.unpaid_amount_npr > 0
        ? existing.unpaid_amount_npr
        : existing.plan_price_npr;
    const snapValidityDays =
      existing.unpaid_validity_days ?? existing.plan_validity_days;

    let newStartDate = existing.start_date;
    let newExpiryDate = existing.expiry_date;
    let newHoursRemaining = existing.hours_remaining;

    if (kind === 'initial') {
      newStartDate =
        todayIso > existing.start_date ? todayIso : existing.start_date;
      newExpiryDate = addDaysToIsoDate(newStartDate, snapValidityDays);
    } else {
      const paidLeftover = Math.max(
        0,
        existing.hours_remaining - existing.unpaid_hours,
      );
      if (existing.expiry_date < todayIso) {
        if (paidLeftover > 0) {
          await client.query(
            `
              INSERT INTO membership_hour_ledger (
                membership_id,
                delta_hours,
                balance_after,
                event_type,
                note,
                recorded_by
              )
              VALUES ($1, $2, $3, 'expired', $4, $5)
            `,
            [
              existing.id,
              -paidLeftover,
              existing.unpaid_hours,
              `Expired leftover hours removed on late renewal payment (old expiry ${existing.expiry_date})`,
              user.email,
            ],
          );
        }
        newHoursRemaining = existing.unpaid_hours;
        newExpiryDate = addDaysToIsoDate(todayIso, snapValidityDays);
      } else {
        newExpiryDate = addDaysToIsoDate(
          existing.expiry_date,
          snapValidityDays,
        );
      }
    }

    const updatedRes = await client.query<MembershipRecord>(
      `
        UPDATE membership
        SET
          start_date = $2::date,
          expiry_date = $3::date,
          hours_remaining = $4,
          unpaid_hours = 0,
          unpaid_amount_npr = 0,
          unpaid_plan_name = NULL,
          unpaid_validity_days = NULL,
          unpaid_kind = NULL,
          payment_status = 'paid',
          updated_at = NOW()
        WHERE id = $1 AND payment_status = 'unpaid'
        RETURNING ${MEMBERSHIP_SELECT_COLS}
      `,
      [existing.id, newStartDate, newExpiryDate, newHoursRemaining],
    );
    if (updatedRes.rows.length === 0) {
      throw new Error('Membership is already paid.');
    }

    await client.query(
      `
        INSERT INTO membership_payment (
          membership_id,
          plan_name,
          amount_npr,
          payment_method,
          payment_reference,
          kind,
          recorded_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `,
      [
        existing.id,
        snapPlanName,
        snapAmount,
        data.payment_method,
        paymentRef,
        kind,
        user.email,
      ],
    );

    const [payRes, ledgerRes] = await Promise.all([
      client.query<MembershipPaymentRecord>(
        `
          SELECT id, membership_id, plan_name, amount_npr, payment_method, payment_reference, kind, recorded_by, created_at::text AS created_at
          FROM membership_payment
          WHERE membership_id = $1
          ORDER BY created_at DESC, id DESC
        `,
        [existing.id],
      ),
      client.query<MembershipHourLedgerRecord>(
        `
          SELECT id, membership_id, booking_id, delta_hours, balance_after, event_type, note, recorded_by, created_at::text AS created_at
          FROM membership_hour_ledger
          WHERE membership_id = $1
          ORDER BY created_at DESC, id DESC
        `,
        [existing.id],
      ),
    ]);

    return {
      membership: updatedRes.rows[0],
      payments: payRes.rows,
      ledger: ledgerRes.rows,
    };
  });

  await recordAuditLog(
    user.email,
    'membership.marked_paid',
    'membership',
    String(result.membership.id),
    `Marked "${result.membership.member_name}" as paid via ${data.payment_method} (expires ${result.membership.expiry_date})`,
  );

  return result;
}

export async function cancelUnpaidMembershipCore(
  user: { email: string },
  data: { membership_id: number },
): Promise<{
  membership: MembershipRecord;
  payments: MembershipPaymentRecord[];
  ledger: MembershipHourLedgerRecord[];
}> {
  const result = await withTransaction(async (client) => {
    const memberRes = await client.query<MembershipRecord>(
      `
        SELECT ${MEMBERSHIP_SELECT_COLS}
        FROM membership
        WHERE id = $1
        FOR UPDATE
      `,
      [data.membership_id],
    );
    const existing = memberRes.rows[0];
    if (!existing) {
      throw new Error('Membership not found.');
    }
    if (!existing.is_active) {
      throw new Error('Membership is already inactive.');
    }
    if (existing.payment_status !== 'unpaid') {
      throw new Error('Only unpaid memberships can be cancelled.');
    }

    const kind: MembershipPaymentKind = existing.unpaid_kind ?? 'initial';
    let updatedRes;

    if (kind === 'renewal') {
      const removedHours = existing.unpaid_hours;
      const remainingPaidHours = Math.max(
        0,
        existing.hours_remaining - removedHours,
      );
      updatedRes = await client.query<MembershipRecord>(
        `
          UPDATE membership
          SET
            hours_remaining = $2,
            unpaid_hours = 0,
            unpaid_amount_npr = 0,
            unpaid_plan_name = NULL,
            unpaid_validity_days = NULL,
            unpaid_kind = NULL,
            payment_status = 'paid',
            updated_at = NOW()
          WHERE id = $1
          RETURNING ${MEMBERSHIP_SELECT_COLS}
        `,
        [existing.id, remainingPaidHours],
      );
      if (removedHours > 0) {
        await client.query(
          `
            INSERT INTO membership_hour_ledger (
              membership_id,
              delta_hours,
              balance_after,
              event_type,
              note,
              recorded_by
            )
            VALUES ($1, $2, $3, 'cancelled', $4, $5)
          `,
          [
            existing.id,
            -removedHours,
            remainingPaidHours,
            `Cancelled unpaid renewal: ${existing.unpaid_plan_name ?? existing.plan_name}`,
            user.email,
          ],
        );
      }
    } else {
      const removedHours = existing.hours_remaining;
      updatedRes = await client.query<MembershipRecord>(
        `
          UPDATE membership
          SET
            hours_remaining = 0,
            unpaid_hours = 0,
            unpaid_amount_npr = 0,
            is_active = FALSE,
            updated_at = NOW()
          WHERE id = $1
          RETURNING ${MEMBERSHIP_SELECT_COLS}
        `,
        [existing.id],
      );
      if (removedHours > 0) {
        await client.query(
          `
            INSERT INTO membership_hour_ledger (
              membership_id,
              delta_hours,
              balance_after,
              event_type,
              note,
              recorded_by
            )
            VALUES ($1, $2, 0, 'cancelled', $3, $4)
          `,
          [
            existing.id,
            -removedHours,
            `Cancelled unpaid sign-up: ${existing.unpaid_plan_name ?? existing.plan_name}`,
            user.email,
          ],
        );
      }
    }

    const [payRes, ledgerRes] = await Promise.all([
      client.query<MembershipPaymentRecord>(
        `
          SELECT id, membership_id, plan_name, amount_npr, payment_method, payment_reference, kind, recorded_by, created_at::text AS created_at
          FROM membership_payment
          WHERE membership_id = $1
          ORDER BY created_at DESC, id DESC
        `,
        [existing.id],
      ),
      client.query<MembershipHourLedgerRecord>(
        `
          SELECT id, membership_id, booking_id, delta_hours, balance_after, event_type, note, recorded_by, created_at::text AS created_at
          FROM membership_hour_ledger
          WHERE membership_id = $1
          ORDER BY created_at DESC, id DESC
        `,
        [existing.id],
      ),
    ]);

    return {
      membership: updatedRes.rows[0],
      payments: payRes.rows,
      ledger: ledgerRes.rows,
      kind,
    };
  });

  await recordAuditLog(
    user.email,
    'membership.unpaid_cancelled',
    'membership',
    String(result.membership.id),
    result.kind === 'renewal'
      ? `Cancelled unpaid renewal for "${result.membership.member_name}"`
      : `Deactivated unpaid sign-up for "${result.membership.member_name}"`,
  );

  return {
    membership: result.membership,
    payments: result.payments,
    ledger: result.ledger,
  };
}
