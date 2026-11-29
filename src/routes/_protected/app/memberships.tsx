import { Suspense, lazy } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { AdminRouteFallback } from '../../../../components/pages/admin-route-fallback';
import {
  getMembershipPlans,
  getMemberships,
} from '../../../lib/admin-server';

const AdminMembershipsPage = lazy(() =>
  import('../../../../components/pages/admin-memberships-page').then((m) => ({
    default: m.AdminMembershipsPage,
  })),
);

export const Route = createFileRoute('/_protected/app/memberships')({
  loader: async () => {
    const [plans, memberships] = await Promise.all([
      getMembershipPlans(),
      getMemberships(),
    ]);
    return { plans, memberships };
  },
  pendingComponent: AdminRouteFallback,
  component: AdminMembershipsRoute,
});

function AdminMembershipsRoute() {
  const data = Route.useLoaderData();
  return (
    <Suspense fallback={<AdminRouteFallback />}>
      <AdminMembershipsPage
        initialPlans={data.plans}
        initialMemberships={data.memberships}
      />
    </Suspense>
  );
}
