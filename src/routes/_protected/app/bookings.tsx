import { Suspense, lazy } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { AdminRouteFallback } from '../../../../components/pages/admin-route-fallback';
import { getBookingsByDate } from '../../../lib/admin-server';

const AdminBookingsPage = lazy(() =>
  import('../../../../components/pages/admin-bookings-page').then((m) => ({
    default: m.AdminBookingsPage,
  })),
);

function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const Route = createFileRoute('/_protected/app/bookings')({
  loader: async () => getBookingsByDate({ data: getTodayIsoDate() }),
  pendingComponent: AdminRouteFallback,
  component: AdminBookingsRoute,
});

function AdminBookingsRoute() {
  const data = Route.useLoaderData();
  return (
    <Suspense fallback={<AdminRouteFallback />}>
      <AdminBookingsPage
        userEmail={data.user.email}
        initialDate={data.date}
        initialPricing={data.pricing}
        initialCourts={data.courts}
        initialBookings={data.bookings}
        initialBlockedSlots={data.blockedSlots}
      />
    </Suspense>
  );
}
