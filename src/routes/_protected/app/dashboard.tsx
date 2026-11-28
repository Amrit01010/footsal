import { Suspense, lazy } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { AdminRouteFallback } from '../../../../components/pages/admin-route-fallback';
import {
  getAdminDashboardCharts,
  getAdminDashboardData,
} from '../../../lib/admin-server';

const AdminDashboardPage = lazy(() =>
  import('../../../../components/pages/admin-dashboard-page').then((m) => ({
    default: m.AdminDashboardPage,
  })),
);

export const Route = createFileRoute('/_protected/app/dashboard')({
  loader: async () => {
    const summary = await getAdminDashboardData();
    return {
      ...summary,
      chartsPromise: getAdminDashboardCharts(),
    };
  },
  pendingComponent: AdminRouteFallback,
  component: AdminDashboardRoute,
});

function AdminDashboardRoute() {
  const data = Route.useLoaderData();
  return (
    <Suspense fallback={<AdminRouteFallback />}>
      <AdminDashboardPage
        userEmail={data.user.email}
        stats={data.stats}
        chartsPromise={data.chartsPromise}
      />
    </Suspense>
  );
}
