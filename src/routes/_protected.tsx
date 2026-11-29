import { Outlet, createFileRoute, redirect } from '@tanstack/react-router';
import { requireAdminSession } from '../lib/admin-server';

export const Route = createFileRoute('/_protected')({
  beforeLoad: async () => {
    const session = await requireAdminSession();
    if (!session.authenticated || !session.user) {
      throw redirect({ to: '/login' });
    }
    return {
      user: session.user,
      sideNavCollapsed: session.sideNavCollapsed,
    };
  },
  component: ProtectedLayout,
});

function ProtectedLayout() {
  return <Outlet />;
}
