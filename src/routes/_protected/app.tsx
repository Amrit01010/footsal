import { Outlet, createFileRoute, useRouterState } from '@tanstack/react-router';
import {
  AdminShell,
  type AdminSection,
} from '../../../components/pages/admin-shell';

interface AdminRouteMeta {
  activeSection: AdminSection;
  title: string;
  subtitle: string;
}

function getAdminRouteMeta(pathname: string): AdminRouteMeta {
  if (pathname.startsWith('/app/bookings')) {
    return {
      activeSection: 'bookings',
      title: 'Bookings',
      subtitle: 'See who’s playing, collect payments, and confirm requests.',
    };
  }
  if (pathname.startsWith('/app/customers')) {
    return {
      activeSection: 'customers',
      title: 'Customers',
      subtitle: 'Booking history, no-show counts, and private staff notes.',
    };
  }
  if (pathname.startsWith('/app/memberships')) {
    return {
      activeSection: 'memberships',
      title: 'Memberships',
      subtitle: 'Manage membership plans, active members, and hour balances.',
    };
  }
  if (pathname.startsWith('/app/trash')) {
    return {
      activeSection: 'trash',
      title: 'Trash',
      subtitle: 'Soft-deleted bookings can be restored or permanently removed.',
    };
  }
  if (pathname.startsWith('/app/settings/logs')) {
    return {
      activeSection: 'logs',
      title: 'Activity log',
      subtitle: 'Immutable record of sensitive actions retained for 2 days.',
    };
  }
  if (pathname.startsWith('/app/settings')) {
    return {
      activeSection: 'settings',
      title: 'Settings',
      subtitle:
        'Configure court count, court names, and peak / off-peak pricing rules.',
    };
  }
  return {
    activeSection: 'dashboard',
    title: 'Dashboard',
    subtitle: 'Live overview of futsal courts, bookings, and peak hours.',
  };
}

export const Route = createFileRoute('/_protected/app')({
  component: ProtectedAppLayout,
});

function ProtectedAppLayout() {
  const { user, sideNavCollapsed } = Route.useRouteContext();
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const meta = getAdminRouteMeta(pathname);

  return (
    <AdminShell
      userEmail={user.email}
      activeSection={meta.activeSection}
      title={meta.title}
      subtitle={meta.subtitle}
      initialSideNavCollapsed={sideNavCollapsed}
    >
      <Outlet />
    </AdminShell>
  );
}
