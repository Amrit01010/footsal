import { Suspense, lazy } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { AdminRouteFallback } from '../../../../components/pages/admin-route-fallback';
import { getCustomers } from '../../../lib/admin-server';

const AdminCustomersPage = lazy(() =>
  import('../../../../components/pages/admin-customers-page').then((m) => ({
    default: m.AdminCustomersPage,
  })),
);

export const Route = createFileRoute('/_protected/app/customers')({
  loader: async () => getCustomers(),
  pendingComponent: AdminRouteFallback,
  component: AdminCustomersRoute,
});

function AdminCustomersRoute() {
  const data = Route.useLoaderData();
  return (
    <Suspense fallback={<AdminRouteFallback />}>
      <AdminCustomersPage
        userEmail={data.user.email}
        initialCustomers={data.customers}
      />
    </Suspense>
  );
}
