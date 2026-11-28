import { Suspense, lazy } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { AdminRouteFallback } from '../../../../components/pages/admin-route-fallback';
import { getTrashBookings } from '../../../lib/admin-server';

const AdminTrashPage = lazy(() =>
  import('../../../../components/pages/admin-trash-page').then((m) => ({
    default: m.AdminTrashPage,
  })),
);

export const Route = createFileRoute('/_protected/app/trash')({
  loader: async () => getTrashBookings(),
  pendingComponent: AdminRouteFallback,
  component: AdminTrashRoute,
});

function AdminTrashRoute() {
  const data = Route.useLoaderData();
  return (
    <Suspense fallback={<AdminRouteFallback />}>
      <AdminTrashPage
        userEmail={data.user.email}
        initialBookings={data.bookings}
      />
    </Suspense>
  );
}
