import { createFileRoute } from '@tanstack/react-router';
import {
  createBooking,
  deleteBooking,
  getBookingsByDate,
  updateBookingPayment,
  updateBookingStatus,
} from '../../../lib/admin-server';
import type {
  BookingStatus,
  PaymentMethod,
  PaymentStatus,
} from '../../../lib/booking-helpers';

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const Route = createFileRoute('/api/admin/bookings')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const url = new URL(request.url);
          const date = url.searchParams.get('date') || getTodayIso();
          const data = await getBookingsByDate({ data: date });
          return Response.json(data);
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Failed to load bookings.';
          const status = message === 'Unauthorized' ? 401 : 500;
          return Response.json({ error: message }, { status });
        }
      },
      POST: async ({ request }) => {
        try {
          const body = (await request.json()) as Record<string, unknown>;
          const action = body.action;

          if (action === 'status') {
            const updated = await updateBookingStatus({
              data: {
                id: Number(body.id),
                status: body.status as BookingStatus,
              },
            });
            return Response.json({ booking: updated });
          }

          if (action === 'payment') {
            const updated = await updateBookingPayment({
              data: {
                id: Number(body.id),
                payment_status: body.payment_status as PaymentStatus,
                payment_method: body.payment_method as PaymentMethod,
                payment_reference:
                  typeof body.payment_reference === 'string'
                    ? body.payment_reference
                    : undefined,
                amount_paid: Number(body.amount_paid ?? 0),
                remark:
                  typeof body.remark === 'string' ? body.remark : undefined,
              },
            });
            return Response.json({ booking: updated });
          }

          if (action === 'create') {
            const created = await createBooking({
              data: {
                court_name: String(body.court_name ?? ''),
                customer_name: String(body.customer_name ?? ''),
                customer_phone: String(body.customer_phone ?? ''),
                booking_date: String(body.booking_date ?? getTodayIso()),
                start_hour: Number(body.start_hour),
                end_hour: Number(body.end_hour),
                status: (body.status as BookingStatus) ?? 'confirmed',
                payment_status:
                  (body.payment_status as PaymentStatus) ?? 'unpaid',
                payment_method: (body.payment_method as PaymentMethod) ?? 'cash',
                payment_reference:
                  typeof body.payment_reference === 'string'
                    ? body.payment_reference
                    : undefined,
                amount_total:
                  body.amount_total !== undefined
                    ? Number(body.amount_total)
                    : undefined,
                amount_paid:
                  body.amount_paid !== undefined
                    ? Number(body.amount_paid)
                    : undefined,
              },
            });
            return Response.json({ booking: created });
          }

          if (action === 'delete') {
            await deleteBooking({ data: { id: Number(body.id) } });
            return Response.json({ ok: true });
          }

          return Response.json({ error: 'Unknown action' }, { status: 400 });
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Request failed.';
          const status = message === 'Unauthorized' ? 401 : 400;
          return Response.json({ error: message }, { status });
        }
      },
    },
  },
});
