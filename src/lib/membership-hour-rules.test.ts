import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from 'bun:test';

setDefaultTimeout(15_000);

if (!process.env.TEST_DATABASE_URL) {
  console.error(
    'FATAL: TEST_DATABASE_URL must be set to run DB tests (never run against production).',
  );
  process.exit(1);
}

import {
  createBookingCore,
  deleteBookingCore,
  restoreBookingCore,
  updateBookingPaymentCore,
  updateBookingStatusCore,
} from './booking-mutations.server';
import { sql } from './db';
import { addDaysToIsoDate } from './booking-helpers';
import {
  getMembershipLifecycleStatus,
  getTodayIsoDate,
} from './membership-helpers';
import {
  cancelUnpaidMembershipCore,
  createMembershipCore,
  markMembershipPaidCore,
  renewMembershipCore,
} from './membership-mutations.server';
import {
  PAYMENT_METHOD_OPTIONS,
  validatePaymentReference,
} from './payment-constraints';

const TEST_USER = { email: 'test-admin@footsal.local' };
const TEST_PHONE = '9800099999';

const createdMembershipIds: number[] = [];
const createdBookingIds: number[] = [];
const createdPlanIds: number[] = [];

async function seedMembershipAndBooking(opts: {
  hoursRemaining: number;
  expiryDate: string;
  bookingDate: string;
  bookingStatus: 'pending' | 'confirmed';
  bookingHours: number;
  deletedAt?: boolean;
}) {
  const memberRows = (await sql`
    INSERT INTO membership (
      member_name,
      contact_person,
      phone,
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
      'Test FC',
      'Tester',
      ${TEST_PHONE},
      'Test 20h Plan',
      10000,
      20,
      30,
      '2026-11-01'::date,
      ${opts.expiryDate}::date,
      ${opts.hoursRemaining},
      'paid'
    )
    RETURNING id
  `) as { id: number }[];
  const membershipId = memberRows[0].id;
  createdMembershipIds.push(membershipId);

  const bookingRows = (await sql`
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
      amount_total,
      amount_paid,
      membership_id,
      membership_hours_used,
      deleted_at,
      deleted_by
    )
    VALUES (
      'Court 1',
      'Test FC',
      ${TEST_PHONE},
      ${opts.bookingDate}::date,
      17,
      ${17 + opts.bookingHours},
      ${opts.bookingStatus},
      'paid',
      'cash',
      0,
      0,
      ${membershipId},
      ${opts.bookingHours},
      ${opts.deletedAt ? new Date().toISOString() : null},
      ${opts.deletedAt ? TEST_USER.email : null}
    )
    RETURNING id
  `) as { id: number }[];
  const bookingId = bookingRows[0].id;
  createdBookingIds.push(bookingId);

  return { membershipId, bookingId };
}

async function cleanupSeeded() {
  if (createdBookingIds.length > 0) {
    await sql`DELETE FROM membership_hour_ledger WHERE booking_id = ANY(${createdBookingIds})`;
    await sql`DELETE FROM booking WHERE id = ANY(${createdBookingIds})`;
    createdBookingIds.length = 0;
  }
  if (createdMembershipIds.length > 0) {
    await sql`DELETE FROM membership_payment WHERE membership_id = ANY(${createdMembershipIds})`;
    await sql`DELETE FROM membership_hour_ledger WHERE membership_id = ANY(${createdMembershipIds})`;
    await sql`DELETE FROM membership WHERE id = ANY(${createdMembershipIds})`;
    createdMembershipIds.length = 0;
  }
  if (createdPlanIds.length > 0) {
    await sql`DELETE FROM membership_plan WHERE id = ANY(${createdPlanIds})`;
    createdPlanIds.length = 0;
  }
}

beforeEach(async () => {
  await cleanupSeeded();
});

afterAll(async () => {
  await cleanupSeeded();
});

describe('membership lifecycle status & payment constraints', () => {
  it('classifies active, expiring soon (<= 7 days), and expired memberships', () => {
    expect(getMembershipLifecycleStatus('2026-12-20', '2026-11-29')).toBe(
      'active',
    );
    expect(getMembershipLifecycleStatus('2026-12-06', '2026-11-29')).toBe(
      'expiring_soon',
    );
    expect(getMembershipLifecycleStatus('2026-11-28', '2026-11-29')).toBe(
      'expired',
    );
  });

  it('requires 5-10 char reference for non-cash only when required', () => {
    expect(PAYMENT_METHOD_OPTIONS.map((o) => o.value)).toEqual([
      'cash',
      'fonepay',
      'bank',
    ]);
    expect(validatePaymentReference('cash', '')).toBeNull();
    expect(validatePaymentReference('fonepay', '1234', true)).not.toBeNull();
    expect(validatePaymentReference('fonepay', 'FP12345', true)).toBeNull();
    expect(validatePaymentReference('bank', '', false)).toBeNull();
  });
});

describe('real server membership booking hour rules', () => {
  it('deducts hours on confirm and returns them on cancel', async () => {
    const { membershipId, bookingId } = await seedMembershipAndBooking({
      hoursRemaining: 10,
      expiryDate: '2027-12-31',
      bookingDate: '2027-01-10',
      bookingStatus: 'pending',
      bookingHours: 2,
    });

    await updateBookingStatusCore(TEST_USER, {
      id: bookingId,
      status: 'confirmed',
    });

    let member = (
      await sql`SELECT hours_remaining FROM membership WHERE id = ${membershipId}`
    )[0] as { hours_remaining: number };
    expect(member.hours_remaining).toBe(8);

    await updateBookingStatusCore(TEST_USER, {
      id: bookingId,
      status: 'cancelled',
    });

    member = (
      await sql`SELECT hours_remaining FROM membership WHERE id = ${membershipId}`
    )[0] as { hours_remaining: number };
    expect(member.hours_remaining).toBe(10);

    const ledger = (await sql`
      SELECT event_type, delta_hours
      FROM membership_hour_ledger
      WHERE booking_id = ${bookingId}
      ORDER BY id ASC
    `) as { event_type: string; delta_hours: number }[];
    expect(ledger).toEqual([
      { event_type: 'used', delta_hours: -2 },
      { event_type: 'returned', delta_hours: 2 },
    ]);
  });

  it('blocks confirming when hours are insufficient or membership is expired', async () => {
    const low = await seedMembershipAndBooking({
      hoursRemaining: 1,
      expiryDate: '2027-12-31',
      bookingDate: '2027-01-10',
      bookingStatus: 'pending',
      bookingHours: 2,
    });

    await expect(
      updateBookingStatusCore(TEST_USER, {
        id: low.bookingId,
        status: 'confirmed',
      }),
    ).rejects.toThrow();

    const lowBooking = (
      await sql`SELECT status FROM booking WHERE id = ${low.bookingId}`
    )[0] as { status: string };
    expect(lowBooking.status).toBe('pending');

    const expired = await seedMembershipAndBooking({
      hoursRemaining: 10,
      expiryDate: '2020-01-01',
      bookingDate: '2027-01-10',
      bookingStatus: 'pending',
      bookingHours: 2,
    });

    await expect(
      updateBookingStatusCore(TEST_USER, {
        id: expired.bookingId,
        status: 'confirmed',
      }),
    ).rejects.toThrow();
  });

  it('allows only one winner on concurrent confirm', async () => {
    const { membershipId, bookingId } = await seedMembershipAndBooking({
      hoursRemaining: 10,
      expiryDate: '2027-12-31',
      bookingDate: '2027-01-10',
      bookingStatus: 'pending',
      bookingHours: 2,
    });

    const results = await Promise.allSettled([
      updateBookingStatusCore(TEST_USER, { id: bookingId, status: 'confirmed' }),
      updateBookingStatusCore(TEST_USER, { id: bookingId, status: 'confirmed' }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const member = (
      await sql`SELECT hours_remaining FROM membership WHERE id = ${membershipId}`
    )[0] as { hours_remaining: number };
    expect(member.hours_remaining).toBe(8);

    const ledger = await sql`
      SELECT id FROM membership_hour_ledger WHERE booking_id = ${bookingId} AND event_type = 'used'
    `;
    expect(ledger).toHaveLength(1);
  });

  it('allows only one winner on concurrent cancel', async () => {
    const { membershipId, bookingId } = await seedMembershipAndBooking({
      hoursRemaining: 8,
      expiryDate: '2027-12-31',
      bookingDate: '2027-01-10',
      bookingStatus: 'confirmed',
      bookingHours: 2,
    });

    const results = await Promise.allSettled([
      updateBookingStatusCore(TEST_USER, { id: bookingId, status: 'cancelled' }),
      updateBookingStatusCore(TEST_USER, { id: bookingId, status: 'cancelled' }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const member = (
      await sql`SELECT hours_remaining FROM membership WHERE id = ${membershipId}`
    )[0] as { hours_remaining: number };
    expect(member.hours_remaining).toBe(10);

    const ledger = await sql`
      SELECT id FROM membership_hour_ledger WHERE booking_id = ${bookingId} AND event_type = 'returned'
    `;
    expect(ledger).toHaveLength(1);
  });

  it('allows only one winner on concurrent cancel and delete', async () => {
    const { membershipId, bookingId } = await seedMembershipAndBooking({
      hoursRemaining: 8,
      expiryDate: '2027-12-31',
      bookingDate: '2027-01-10',
      bookingStatus: 'confirmed',
      bookingHours: 2,
    });

    const results = await Promise.allSettled([
      updateBookingStatusCore(TEST_USER, { id: bookingId, status: 'cancelled' }),
      deleteBookingCore(TEST_USER, { id: bookingId, remark: 'Duplicate' }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);

    const member = (
      await sql`SELECT hours_remaining FROM membership WHERE id = ${membershipId}`
    )[0] as { hours_remaining: number };
    expect(member.hours_remaining).toBe(10);

    const ledger = await sql`
      SELECT id FROM membership_hour_ledger WHERE booking_id = ${bookingId} AND event_type = 'returned'
    `;
    expect(ledger).toHaveLength(1);
  });

  it('allows only one winner on concurrent restore', async () => {
    const { membershipId, bookingId } = await seedMembershipAndBooking({
      hoursRemaining: 10,
      expiryDate: '2027-12-31',
      bookingDate: '2027-01-10',
      bookingStatus: 'confirmed',
      bookingHours: 2,
      deletedAt: true,
    });

    const results = await Promise.allSettled([
      restoreBookingCore(TEST_USER, { id: bookingId }),
      restoreBookingCore(TEST_USER, { id: bookingId }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const member = (
      await sql`SELECT hours_remaining FROM membership WHERE id = ${membershipId}`
    )[0] as { hours_remaining: number };
    expect(member.hours_remaining).toBe(8);

    const ledger = await sql`
      SELECT id FROM membership_hour_ledger WHERE booking_id = ${bookingId} AND event_type = 'used'
    `;
    expect(ledger).toHaveLength(1);
  });

  it('allows only one winner when two different bookings on the same membership are confirmed concurrently with hours for only one', async () => {
    const first = await seedMembershipAndBooking({
      hoursRemaining: 2,
      expiryDate: '2027-12-31',
      bookingDate: '2027-01-10',
      bookingStatus: 'pending',
      bookingHours: 2,
    });
    const secondRows = (await sql`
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
        amount_total,
        amount_paid,
        membership_id,
        membership_hours_used
      )
      VALUES (
        'Court 2',
        'Test FC',
        ${TEST_PHONE},
        '2027-01-11'::date,
        18,
        20,
        'pending',
        'paid',
        'cash',
        0,
        0,
        ${first.membershipId},
        2
      )
      RETURNING id
    `) as { id: number }[];
    const secondBookingId = secondRows[0].id;
    createdBookingIds.push(secondBookingId);

    const results = await Promise.allSettled([
      updateBookingStatusCore(TEST_USER, {
        id: first.bookingId,
        status: 'confirmed',
      }),
      updateBookingStatusCore(TEST_USER, {
        id: secondBookingId,
        status: 'confirmed',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toContain(
      'Not enough membership hours remaining',
    );

    const member = (
      await sql`SELECT hours_remaining FROM membership WHERE id = ${first.membershipId}`
    )[0] as { hours_remaining: number };
    expect(member.hours_remaining).toBe(0);

    const bookings = (await sql`
      SELECT id, status
      FROM booking
      WHERE id IN (${first.bookingId}, ${secondBookingId})
    `) as { id: number; status: string }[];
    const winnerId = (fulfilled[0] as PromiseFulfilledResult<{ id: number }>)
      .value.id;
    const loserId =
      winnerId === first.bookingId ? secondBookingId : first.bookingId;

    expect(bookings.find((b) => b.id === winnerId)?.status).toBe('confirmed');
    expect(bookings.find((b) => b.id === loserId)?.status).toBe('pending');

    const winnerLedger = await sql`
      SELECT id FROM membership_hour_ledger WHERE booking_id = ${winnerId}
    `;
    const loserLedger = await sql`
      SELECT id FROM membership_hour_ledger WHERE booking_id = ${loserId}
    `;
    expect(winnerLedger).toHaveLength(1);
    expect(loserLedger).toHaveLength(0);
  });

  it('allows only one winner when two different deleted bookings on the same membership are restored concurrently with hours for only one', async () => {
    const first = await seedMembershipAndBooking({
      hoursRemaining: 2,
      expiryDate: '2027-12-31',
      bookingDate: '2027-01-10',
      bookingStatus: 'confirmed',
      bookingHours: 2,
      deletedAt: true,
    });
    const secondRows = (await sql`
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
        amount_total,
        amount_paid,
        membership_id,
        membership_hours_used,
        deleted_at,
        deleted_by
      )
      VALUES (
        'Court 2',
        'Test FC',
        ${TEST_PHONE},
        '2027-01-11'::date,
        18,
        20,
        'confirmed',
        'paid',
        'cash',
        0,
        0,
        ${first.membershipId},
        2,
        NOW(),
        ${TEST_USER.email}
      )
      RETURNING id
    `) as { id: number }[];
    const secondBookingId = secondRows[0].id;
    createdBookingIds.push(secondBookingId);

    const results = await Promise.allSettled([
      restoreBookingCore(TEST_USER, { id: first.bookingId }),
      restoreBookingCore(TEST_USER, { id: secondBookingId }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toContain(
      'Not enough membership hours remaining',
    );

    const member = (
      await sql`SELECT hours_remaining FROM membership WHERE id = ${first.membershipId}`
    )[0] as { hours_remaining: number };
    expect(member.hours_remaining).toBe(0);

    const bookings = (await sql`
      SELECT id, deleted_at
      FROM booking
      WHERE id IN (${first.bookingId}, ${secondBookingId})
    `) as { id: number; deleted_at: string | null }[];
    const winnerId = (
      fulfilled[0] as PromiseFulfilledResult<{ restored: { id: number } }>
    ).value.restored.id;
    const loserId =
      winnerId === first.bookingId ? secondBookingId : first.bookingId;

    expect(bookings.find((b) => b.id === winnerId)?.deleted_at).toBeNull();
    expect(bookings.find((b) => b.id === loserId)?.deleted_at).not.toBeNull();

    const winnerLedger = await sql`
      SELECT id FROM membership_hour_ledger WHERE booking_id = ${winnerId}
    `;
    const loserLedger = await sql`
      SELECT id FROM membership_hour_ledger WHERE booking_id = ${loserId}
    `;
    expect(winnerLedger).toHaveLength(1);
    expect(loserLedger).toHaveLength(0);
  });

  it('makes recurring createBooking all-or-nothing under concurrent hour contention', async () => {
    const memberRows = (await sql`
      INSERT INTO membership (
        member_name,
        contact_person,
        phone,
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
        'Series Test FC',
        'Tester',
        ${TEST_PHONE},
        'Test 3h Plan',
        3000,
        3,
        30,
        '2026-11-01'::date,
        '2027-12-31'::date,
        3,
        'paid'
      )
      RETURNING id
    `) as { id: number }[];
    const membershipId = memberRows[0].id;
    createdMembershipIds.push(membershipId);

    const results = await Promise.allSettled([
      createBookingCore(TEST_USER, {
        court_name: 'Court 1',
        customer_name: 'Series Test FC',
        customer_phone: TEST_PHONE,
        booking_date: '2027-02-01',
        start_hour: 17,
        end_hour: 18,
        status: 'confirmed',
        payment_status: 'paid',
        payment_method: 'cash',
        repeat_dates: ['2027-02-01', '2027-02-02', '2027-02-03'],
        membership_id: membershipId,
        use_membership_hours: true,
      }),
      createBookingCore(TEST_USER, {
        court_name: 'Court 2',
        customer_name: 'Series Test FC',
        customer_phone: TEST_PHONE,
        booking_date: '2027-02-04',
        start_hour: 17,
        end_hour: 18,
        status: 'confirmed',
        payment_status: 'paid',
        payment_method: 'cash',
        repeat_dates: ['2027-02-04', '2027-02-05'],
        membership_id: membershipId,
        use_membership_hours: true,
      }),
    ]);

    const createdForCleanup = (await sql`
      SELECT id, booking_date::text AS booking_date
      FROM booking
      WHERE membership_id = ${membershipId}
    `) as { id: number; booking_date: string }[];
    for (const row of createdForCleanup) {
      createdBookingIds.push(row.id);
    }

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const seriesACount = createdForCleanup.filter((r) =>
      ['2027-02-01', '2027-02-02', '2027-02-03'].includes(r.booking_date),
    ).length;
    const seriesBCount = createdForCleanup.filter((r) =>
      ['2027-02-04', '2027-02-05'].includes(r.booking_date),
    ).length;

    // All-or-nothing: one series has all its dates, the other has 0.
    expect(
      (seriesACount === 3 && seriesBCount === 0) ||
        (seriesACount === 0 && seriesBCount === 2),
    ).toBe(true);

    const member = (
      await sql`SELECT hours_remaining FROM membership WHERE id = ${membershipId}`
    )[0] as { hours_remaining: number };
    expect(member.hours_remaining).toBe(3 - createdForCleanup.length);
  });
});

describe('Fix 3: unpaid memberships, mark as paid, cancel unpaid & constraints', () => {
  it('enforces 0 <= unpaid_hours <= hours_remaining at the database level', async () => {
    await expect(
      Promise.resolve(
        sql`
          INSERT INTO membership (
            member_name, phone, plan_name, plan_price_npr, plan_included_hours, plan_validity_days,
            start_date, expiry_date, hours_remaining, unpaid_hours, payment_status
          )
          VALUES (
            'Invalid Unpaid', ${TEST_PHONE}, 'Test', 1000, 10, 30,
            '2026-11-01'::date, '2026-12-01'::date, 5, 6, 'unpaid'
          )
        `,
      ),
    ).rejects.toThrow();
  });

  it('blocks unpaid new sign-ups on create, confirm, and restore, and marks paid with snapshotted plan/amount even if plan edited', async () => {
    const planRows = (await sql`
      INSERT INTO membership_plan (name, price_npr, included_hours, validity_days, is_active)
      VALUES ('Fix3 Initial Plan', 8000, 10, 30, TRUE)
      RETURNING id
    `) as { id: number }[];
    const planId = planRows[0].id;
    createdPlanIds.push(planId);

    const todayIso = getTodayIsoDate();
    const created = await createMembershipCore(TEST_USER, {
      member_name: 'Unpaid New FC',
      contact_person: 'Ram',
      phone: TEST_PHONE,
      plan_id: planId,
      start_date: todayIso,
      payment_method: 'cash',
      payment_status: 'unpaid',
    });
    createdMembershipIds.push(created.id);

    expect(created.payment_status).toBe('unpaid');
    expect(created.hours_remaining).toBe(10);
    expect(created.unpaid_hours).toBe(10);
    expect(created.unpaid_amount_npr).toBe(8000);

    // No premature payment row inserted
    const paymentsBefore = await sql`
      SELECT id FROM membership_payment WHERE membership_id = ${created.id}
    `;
    expect(paymentsBefore).toHaveLength(0);

    // Cannot use hours on create
    await expect(
      createBookingCore(TEST_USER, {
        court_name: 'Court 1',
        customer_name: 'Unpaid New FC',
        customer_phone: TEST_PHONE,
        booking_date: addDaysToIsoDate(todayIso, 1),
        start_hour: 10,
        end_hour: 12,
        status: 'confirmed',
        payment_status: 'paid',
        payment_method: 'cash',
        membership_id: created.id,
        use_membership_hours: true,
      }),
    ).rejects.toThrow('unpaid');

    // Edit plan price/name after sign-up
    await sql`
      UPDATE membership_plan
      SET name = 'Edited Plan Name', price_npr = 99999
      WHERE id = ${planId}
    `;

    // Double "Mark as paid" -> only one wins, uses snapshotted amount/name
    const payResults = await Promise.allSettled([
      markMembershipPaidCore(TEST_USER, {
        membership_id: created.id,
        payment_method: 'fonepay',
        payment_reference: 'FP12345',
      }),
      markMembershipPaidCore(TEST_USER, {
        membership_id: created.id,
        payment_method: 'fonepay',
        payment_reference: 'FP12345',
      }),
    ]);

    expect(payResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(payResults.filter((r) => r.status === 'rejected')).toHaveLength(1);

    const paymentsAfter = (await sql`
      SELECT plan_name, amount_npr, payment_method, payment_reference, kind
      FROM membership_payment
      WHERE membership_id = ${created.id}
    `) as {
      plan_name: string;
      amount_npr: number;
      payment_method: string;
      payment_reference: string | null;
      kind: string;
    }[];
    expect(paymentsAfter).toHaveLength(1);
    expect(paymentsAfter[0]).toEqual({
      plan_name: 'Fix3 Initial Plan',
      amount_npr: 8000,
      payment_method: 'fonepay',
      payment_reference: 'FP12345',
      kind: 'initial',
    });
  });

  it('supports partially paid member (unpaid renewal), blocks renewal while owing, returns hours on cancel, and cancels unpaid renewal cleanly', async () => {
    const planRows = (await sql`
      INSERT INTO membership_plan (name, price_npr, included_hours, validity_days, is_active)
      VALUES ('Fix3 Renewal Plan', 6000, 10, 30, TRUE)
      RETURNING id
    `) as { id: number }[];
    const planId = planRows[0].id;
    createdPlanIds.push(planId);

    const todayIso = getTodayIsoDate();
    const initialExpiry = addDaysToIsoDate(todayIso, 15);
    const memberRows = (await sql`
      INSERT INTO membership (
        member_name, contact_person, phone, plan_id, plan_name, plan_price_npr,
        plan_included_hours, plan_validity_days, start_date, expiry_date,
        hours_remaining, unpaid_hours, payment_status
      )
      VALUES (
        'Partial FC', 'Sita', ${TEST_PHONE}, ${planId}, 'Initial 5h', 3000,
        5, 15, ${todayIso}::date, ${initialExpiry}::date,
        4, 0, 'paid'
      )
      RETURNING id
    `) as { id: number }[];
    const membershipId = memberRows[0].id;
    createdMembershipIds.push(membershipId);

    // Unpaid renewal adds 10 unpaid hours without extending expiry_date
    const renewed = await renewMembershipCore(TEST_USER, {
      membership_id: membershipId,
      plan_id: planId,
      payment_method: 'cash',
      payment_status: 'unpaid',
    });
    expect(renewed.membership.hours_remaining).toBe(14);
    expect(renewed.membership.unpaid_hours).toBe(10);
    expect(renewed.membership.expiry_date).toBe(initialExpiry);
    expect(renewed.payments).toHaveLength(0);

    // Renewal while owing is blocked
    await expect(
      renewMembershipCore(TEST_USER, {
        membership_id: membershipId,
        plan_id: planId,
        payment_method: 'cash',
        payment_status: 'paid',
      }),
    ).rejects.toThrow('unpaid balance');

    // Can still use up to 4 already-paid hours, but cannot use 5 hours
    await expect(
      createBookingCore(TEST_USER, {
        court_name: 'Court 1',
        customer_name: 'Partial FC',
        customer_phone: TEST_PHONE,
        booking_date: addDaysToIsoDate(todayIso, 1),
        start_hour: 10,
        end_hour: 15,
        status: 'confirmed',
        payment_status: 'paid',
        payment_method: 'cash',
        membership_id: membershipId,
        use_membership_hours: true,
      }),
    ).rejects.toThrow('paid membership hours');

    const booking = await createBookingCore(TEST_USER, {
      court_name: 'Court 1',
      customer_name: 'Partial FC',
      customer_phone: TEST_PHONE,
      booking_date: addDaysToIsoDate(todayIso, 1),
      start_hour: 10,
      end_hour: 13,
      status: 'confirmed',
      payment_status: 'paid',
      payment_method: 'cash',
      membership_id: membershipId,
      use_membership_hours: true,
    });
    createdBookingIds.push(booking.id);

    // 4 paid - 3 used = 1 paid hr left (+ 10 unpaid = 11 total)
    let m = (
      await sql`SELECT hours_remaining, unpaid_hours FROM membership WHERE id = ${membershipId}`
    )[0] as { hours_remaining: number; unpaid_hours: number };
    expect(m.hours_remaining).toBe(11);
    expect(m.unpaid_hours).toBe(10);

    // Cancelling returns the 3 hours even though membership has unpaid renewal
    await updateBookingStatusCore(TEST_USER, {
      id: booking.id,
      status: 'cancelled',
    });
    m = (
      await sql`SELECT hours_remaining, unpaid_hours FROM membership WHERE id = ${membershipId}`
    )[0] as { hours_remaining: number; unpaid_hours: number };
    expect(m.hours_remaining).toBe(14);
    expect(m.unpaid_hours).toBe(10);

    // Cancel unpaid renewal removes only the 10 unpaid hours and restores paid status
    const cancelledUnpaid = await cancelUnpaidMembershipCore(TEST_USER, {
      membership_id: membershipId,
    });
    expect(cancelledUnpaid.membership.payment_status).toBe('paid');
    expect(cancelledUnpaid.membership.hours_remaining).toBe(4);
    expect(cancelledUnpaid.membership.unpaid_hours).toBe(0);
    expect(cancelledUnpaid.membership.expiry_date).toBe(initialExpiry);
  });

  it('removes expired leftover paid hours when a renewal is paid after old expiry, and allows cancel on expired unpaid sign-up', async () => {
    const todayIso = getTodayIsoDate();
    const pastExpiry = addDaysToIsoDate(todayIso, -5);

    // Case 1: Late renewal payment after old expiry
    const lateMemberRows = (await sql`
      INSERT INTO membership (
        member_name, contact_person, phone, plan_name, plan_price_npr,
        plan_included_hours, plan_validity_days, start_date, expiry_date,
        hours_remaining, unpaid_hours, unpaid_amount_npr, unpaid_plan_name,
        unpaid_validity_days, unpaid_kind, payment_status
      )
      VALUES (
        'Late Renewal FC', 'Hari', ${TEST_PHONE}, 'Renewal 20h', 12000,
        20, 30, '2026-10-01'::date, ${pastExpiry}::date,
        23, 20, 12000, 'Renewal 20h', 30, 'renewal', 'unpaid'
      )
      RETURNING id
    `) as { id: number }[];
    const lateId = lateMemberRows[0].id;
    createdMembershipIds.push(lateId);

    const paidLate = await markMembershipPaidCore(TEST_USER, {
      membership_id: lateId,
      payment_method: 'cash',
    });
    expect(paidLate.membership.payment_status).toBe('paid');
    expect(paidLate.membership.hours_remaining).toBe(20);
    expect(paidLate.membership.unpaid_hours).toBe(0);
    expect(paidLate.membership.expiry_date).toBe(
      addDaysToIsoDate(todayIso, 30),
    );
    expect(
      paidLate.ledger.some(
        (l) => l.event_type === 'expired' && l.delta_hours === -3,
      ),
    ).toBe(true);

    // Case 2: Cancel expired unpaid new sign-up deactivates without deleting history
    const expiredSignupRows = (await sql`
      INSERT INTO membership (
        member_name, contact_person, phone, plan_name, plan_price_npr,
        plan_included_hours, plan_validity_days, start_date, expiry_date,
        hours_remaining, unpaid_hours, unpaid_amount_npr, unpaid_plan_name,
        unpaid_validity_days, unpaid_kind, payment_status
      )
      VALUES (
        'Expired Signup FC', 'Gita', ${TEST_PHONE}, '10h Plan', 5000,
        10, 30, '2026-10-01'::date, ${pastExpiry}::date,
        10, 10, 5000, '10h Plan', 30, 'initial', 'unpaid'
      )
      RETURNING id
    `) as { id: number }[];
    const expId = expiredSignupRows[0].id;
    createdMembershipIds.push(expId);

    const cancelledSignup = await cancelUnpaidMembershipCore(TEST_USER, {
      membership_id: expId,
    });
    expect(cancelledSignup.membership.is_active).toBe(false);
    expect(cancelledSignup.membership.hours_remaining).toBe(0);
    expect(
      cancelledSignup.ledger.some(
        (l) => l.event_type === 'cancelled' && l.delta_hours === -10,
      ),
    ).toBe(true);
  });

  it('verifies existing-data backfill on test-membership left Butwal United FC with 20 unpaid hours and 0 payments', async () => {
    const rows = (await sql`
      SELECT id, member_name, hours_remaining, unpaid_hours, unpaid_amount_npr, unpaid_kind, payment_status
      FROM membership
      WHERE member_name = 'Butwal United FC' AND phone = '9889898989'
      LIMIT 1
    `) as {
      id: number;
      member_name: string;
      hours_remaining: number;
      unpaid_hours: number;
      unpaid_amount_npr: number;
      unpaid_kind: string | null;
      payment_status: string;
    }[];

    if (rows.length > 0) {
      const m = rows[0];
      expect(m.payment_status).toBe('unpaid');
      expect(m.hours_remaining).toBe(20);
      expect(m.unpaid_hours).toBe(20);
      expect(m.unpaid_amount_npr).toBe(12000);
      expect(m.unpaid_kind).toBe('initial');

      const pays = await sql`
        SELECT id FROM membership_payment WHERE membership_id = ${m.id}
      `;
      expect(pays).toHaveLength(0);
    }
  });
});

describe('Fix 5: block money payment edits on membership-covered bookings', () => {
  it('blocks quick cash paid and edit payment on membership-covered bookings while allowing normal bookings', async () => {
    const planRows = (await sql`
      INSERT INTO membership_plan (name, price_npr, included_hours, validity_days, is_active)
      VALUES ('Test Fix5 Plan', 6000, 10, 30, true)
      RETURNING id
    `) as { id: number }[];
    const planId = planRows[0].id;
    createdPlanIds.push(planId);

    const todayIso = getTodayIsoDate();
    const member = await createMembershipCore(TEST_USER, {
      member_name: 'Fix5 FC',
      contact_person: 'Kiran',
      phone: TEST_PHONE,
      plan_id: planId,
      start_date: todayIso,
      payment_method: 'cash',
      payment_status: 'paid',
    });
    createdMembershipIds.push(member.id);

    const bookingDate = addDaysToIsoDate(todayIso, 2);
    const memberBooking = await createBookingCore(TEST_USER, {
      court_name: 'Court 1',
      customer_name: 'Fix5 FC',
      customer_phone: TEST_PHONE,
      booking_date: bookingDate,
      start_hour: 10,
      end_hour: 12,
      status: 'confirmed',
      payment_status: 'unpaid',
      payment_method: 'cash',
      membership_id: member.id,
      use_membership_hours: true,
    });
    createdBookingIds.push(memberBooking.id);

    // Quick cash / revert to unpaid must be blocked
    await expect(
      updateBookingPaymentCore(TEST_USER, {
        id: memberBooking.id,
        payment_status: 'unpaid',
        payment_method: 'cash',
        amount_paid: 0,
        remark: 'Trying to edit membership booking payment',
      }),
    ).rejects.toThrow('Covered by membership');

    // Non-cash payment edit must also be blocked
    await expect(
      updateBookingPaymentCore(TEST_USER, {
        id: memberBooking.id,
        payment_status: 'paid',
        payment_method: 'fonepay',
        payment_reference: 'FP12345',
        amount_paid: 1500,
        remark: 'Trying to switch to fonepay',
      }),
    ).rejects.toThrow('Covered by membership');

    const dbMemberBooking = (
      await sql`
        SELECT payment_status, payment_method, payment_reference, amount_paid
        FROM booking
        WHERE id = ${memberBooking.id}
      `
    )[0] as {
      payment_status: string;
      payment_method: string;
      payment_reference: string | null;
      amount_paid: number;
    };
    expect(dbMemberBooking.payment_status).toBe(memberBooking.payment_status);
    expect(dbMemberBooking.payment_method).toBe('cash');
    expect(dbMemberBooking.payment_reference).toBeNull();
    expect(dbMemberBooking.amount_paid).toBe(0);

    // Normal (non-membership) booking still updates payment as before
    const normalBooking = await createBookingCore(TEST_USER, {
      court_name: 'Court 1',
      customer_name: 'Walkin Player',
      customer_phone: TEST_PHONE,
      booking_date: bookingDate,
      start_hour: 13,
      end_hour: 14,
      status: 'confirmed',
      payment_status: 'unpaid',
      payment_method: 'cash',
      amount_total: 1500,
      amount_paid: 0,
    });
    createdBookingIds.push(normalBooking.id);

    const paidNormal = await updateBookingPaymentCore(TEST_USER, {
      id: normalBooking.id,
      payment_status: 'paid',
      payment_method: 'fonepay',
      payment_reference: 'FP98765',
      amount_paid: 1500,
    });
    expect(paidNormal.payment_status).toBe('paid');
    expect(paidNormal.payment_method).toBe('fonepay');
    expect(paidNormal.payment_reference).toBe('FP98765');
    expect(paidNormal.amount_paid).toBe(1500);
  });
});
