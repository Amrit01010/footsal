import { Suspense, lazy } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { AdminRouteFallback } from '../../../../../components/pages/admin-route-fallback';
import { getCourtSettings } from '../../../../lib/admin-server';

const AdminSettingsPage = lazy(() =>
  import('../../../../../components/pages/admin-settings-page').then((m) => ({
    default: m.AdminSettingsPage,
  })),
);

export const Route = createFileRoute('/_protected/app/settings/')({
  loader: async () => getCourtSettings(),
  pendingComponent: AdminRouteFallback,
  component: AdminSettingsRoute,
});

function AdminSettingsRoute() {
  const data = Route.useLoaderData();
  return (
    <Suspense fallback={<AdminRouteFallback />}>
      <AdminSettingsPage
        userEmail={data.user.email}
        initialPricing={data.pricing}
        initialCourts={data.courts}
        initialNotifications={data.notifications}
      />
    </Suspense>
  );
}
