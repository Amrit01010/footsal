import { sql, withTransaction } from './db';

export async function applyMembershipFix3Schema(): Promise<void> {
  await sql`
    ALTER TABLE membership
      ADD COLUMN IF NOT EXISTS unpaid_hours INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS unpaid_amount_npr INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS unpaid_plan_name TEXT,
      ADD COLUMN IF NOT EXISTS unpaid_validity_days INTEGER,
      ADD COLUMN IF NOT EXISTS unpaid_kind TEXT,
      ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE
  `;

  await sql`
    ALTER TABLE membership
      DROP CONSTRAINT IF EXISTS membership_unpaid_hours_check
  `;
  await sql`
    ALTER TABLE membership
      ADD CONSTRAINT membership_unpaid_hours_check
      CHECK (unpaid_hours >= 0 AND unpaid_hours <= hours_remaining)
  `;

  await sql`
    ALTER TABLE membership
      DROP CONSTRAINT IF EXISTS membership_unpaid_amount_check
  `;
  await sql`
    ALTER TABLE membership
      ADD CONSTRAINT membership_unpaid_amount_check
      CHECK (unpaid_amount_npr >= 0)
  `;

  await sql`
    ALTER TABLE membership
      DROP CONSTRAINT IF EXISTS membership_unpaid_kind_check
  `;
  await sql`
    ALTER TABLE membership
      ADD CONSTRAINT membership_unpaid_kind_check
      CHECK (unpaid_kind IS NULL OR unpaid_kind IN ('initial', 'renewal'))
  `;

  await sql`
    ALTER TABLE membership_hour_ledger
      DROP CONSTRAINT IF EXISTS membership_hour_ledger_event_type_check
  `;
  await sql`
    ALTER TABLE membership_hour_ledger
      ADD CONSTRAINT membership_hour_ledger_event_type_check
      CHECK (event_type IN ('added', 'renewed', 'used', 'returned', 'expired', 'cancelled'))
  `;
}

export async function runUnpaidMembershipBackfill(): Promise<{
  backfilledCount: number;
  deletedPaymentCount: number;
}> {
  return withTransaction(async (client) => {
    const unpaidRes = await client.query<{
      id: number;
      member_name: string;
      phone: string;
      plan_name: string;
      plan_price_npr: number;
      plan_included_hours: number;
      plan_validity_days: number;
      hours_remaining: number;
      unpaid_kind: string | null;
    }>(
      `
        SELECT
          id,
          member_name,
          phone,
          plan_name,
          plan_price_npr,
          plan_included_hours,
          plan_validity_days,
          hours_remaining,
          unpaid_kind
        FROM membership
        WHERE payment_status = 'unpaid'
          AND unpaid_kind IS NULL
          AND is_active = TRUE
        FOR UPDATE
      `,
    );

    if (unpaidRes.rows.length === 0) {
      return { backfilledCount: 0, deletedPaymentCount: 0 };
    }

    if (unpaidRes.rows.length !== 1) {
      throw new Error(
        `Unexpected unpaid membership count (${unpaidRes.rows.length}); aborting backfill.`,
      );
    }

    const row = unpaidRes.rows[0];
    if (
      row.member_name !== 'Butwal United FC' ||
      row.phone !== '9889898989' ||
      row.plan_name !== '20-Hours Pack' ||
      row.plan_price_npr !== 12000 ||
      row.plan_included_hours !== 20 ||
      row.plan_validity_days !== 30 ||
      row.hours_remaining !== 20
    ) {
      throw new Error(
        `Unpaid membership record differs from expected state (${JSON.stringify(row)}); aborting backfill.`,
      );
    }

    const ledgerRes = await client.query<{ count: number }>(
      `
        SELECT count(*)::int AS count
        FROM membership_hour_ledger
        WHERE membership_id = $1
          AND event_type IN ('used', 'returned')
      `,
      [row.id],
    );
    if ((ledgerRes.rows[0]?.count ?? 0) > 0) {
      throw new Error(
        `Unpaid membership ${row.id} already has used/returned ledger entries; aborting backfill.`,
      );
    }

    const payRes = await client.query<{
      id: number;
      amount_npr: number;
      payment_method: string;
      payment_reference: string | null;
      kind: string;
    }>(
      `
        SELECT id, amount_npr, payment_method, payment_reference, kind
        FROM membership_payment
        WHERE membership_id = $1
      `,
      [row.id],
    );
    if (payRes.rows.length !== 1) {
      throw new Error(
        `Expected 1 premature payment row for membership ${row.id}, found ${payRes.rows.length}; aborting backfill.`,
      );
    }
    const pay = payRes.rows[0];
    if (
      pay.amount_npr !== 12000 ||
      pay.payment_method !== 'cash' ||
      pay.payment_reference !== null ||
      pay.kind !== 'initial'
    ) {
      throw new Error(
        `Payment row ${pay.id} differs from expected state (${JSON.stringify(pay)}); aborting backfill.`,
      );
    }

    await client.query(`DELETE FROM membership_payment WHERE id = $1`, [
      pay.id,
    ]);

    await client.query(
      `
        UPDATE membership
        SET
          unpaid_hours = hours_remaining,
          unpaid_amount_npr = plan_price_npr,
          unpaid_plan_name = plan_name,
          unpaid_validity_days = plan_validity_days,
          unpaid_kind = 'initial',
          updated_at = NOW()
        WHERE id = $1
      `,
      [row.id],
    );

    return { backfilledCount: 1, deletedPaymentCount: 1 };
  });
}
