import { Suspense, lazy } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { AdminRouteFallback } from '../../../../../components/pages/admin-route-fallback';
import { getAuditLogs } from '../../../../lib/admin-server';

const AdminLogsPage = lazy(() =>
  import('../../../../../components/pages/admin-logs-page').then((m) => ({
    default: m.AdminLogsPage,
  })),
);

export const Route = createFileRoute('/_protected/app/settings/logs')({
  loader: async () => getAuditLogs({ data: { limit: 20 } }),
  pendingComponent: AdminRouteFallback,
  component: AdminLogsRoute,
});

function AdminLogsRoute() {
  const data = Route.useLoaderData();
  return (
    <Suspense fallback={<AdminRouteFallback />}>
      <AdminLogsPage
        userEmail={data.user.email}
        initialLogs={data.logs}
        initialTotalCount={data.totalCount}
        initialLimit={data.limit}
      />
    </Suspense>
  );
}
