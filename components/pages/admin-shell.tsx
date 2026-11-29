'use client';

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react';
import { Link } from '@tanstack/react-router';
import {
  Award,
  CalendarDays,
  LayoutDashboard,
  ScrollText,
  Settings,
  Trash2,
  Users,
} from 'lucide-react';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Avatar } from '@astryxdesign/core/Avatar';
import { HStack } from '@astryxdesign/core/HStack';
import { LinkProvider } from '@astryxdesign/core/Link';
import {
  SideNav,
  SideNavHeading,
  SideNavItem,
  SideNavSection,
} from '@astryxdesign/core/SideNav';
import { Heading, Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';

export type AdminSection =
  | 'dashboard'
  | 'bookings'
  | 'customers'
  | 'memberships'
  | 'trash'
  | 'settings'
  | 'logs';

interface AdminShellProps {
  userEmail: string;
  activeSection: AdminSection;
  title: string;
  subtitle?: string;
  headerActions?: ReactNode;
  initialSideNavCollapsed?: boolean;
  children: ReactNode;
}

const AdminHeaderActionsContext = createContext<
  ((actions: ReactNode) => void) | null
>(null);

export function useAdminHeaderActions(actions: ReactNode): void {
  const setHeaderActions = useContext(AdminHeaderActionsContext);
  useEffect(() => {
    if (!setHeaderActions) return;
    setHeaderActions(actions);
    return () => setHeaderActions(null);
  }, [setHeaderActions, actions]);
}

type AdminRouterLinkProps = ComponentPropsWithoutRef<'a'> & {
  to?: string;
};

function AdminRouterLink({
  href,
  to,
  ref,
  ...props
}: AdminRouterLinkProps & { ref?: React.Ref<HTMLAnchorElement> }) {
  const target = to ?? href ?? '';
  if (target.startsWith('/')) {
    return <Link ref={ref} to={target} {...props} />;
  }
  return <a ref={ref} href={href} {...props} />;
}

const SIDENAV_COLLAPSED_STORAGE_KEY = 'fc-admin-sidenav-collapsed';
const SIDENAV_COLLAPSED_COOKIE_KEY = 'fc_admin_sidenav_collapsed';
const sideNavListeners = new Set<() => void>();
let inMemoryCollapsed: boolean | null = null;

function readSideNavCollapsedCookie(): boolean | null {
  if (typeof document === 'undefined') return null;
  for (const part of document.cookie.split(';')) {
    const [rawKey, ...rest] = part.trim().split('=');
    if (rawKey === SIDENAV_COLLAPSED_COOKIE_KEY) {
      const value = rest.join('=');
      if (value === '1') return true;
      if (value === '0') return false;
    }
  }
  return null;
}

function readSideNavCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  const cookieValue = readSideNavCollapsedCookie();
  if (cookieValue !== null) return cookieValue;
  try {
    const stored = window.localStorage.getItem(SIDENAV_COLLAPSED_STORAGE_KEY);
    if (stored === 'true') return true;
    if (stored === 'false') return false;
  } catch {
    // Ignore storage access errors (e.g. private browsing)
  }
  return inMemoryCollapsed ?? false;
}

function subscribeSideNavCollapsed(listener: () => void): () => void {
  sideNavListeners.add(listener);
  if (typeof window === 'undefined') {
    return () => {
      sideNavListeners.delete(listener);
    };
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === SIDENAV_COLLAPSED_STORAGE_KEY) {
      inMemoryCollapsed = null;
      listener();
    }
  };
  window.addEventListener('storage', handleStorage);
  return () => {
    sideNavListeners.delete(listener);
    window.removeEventListener('storage', handleStorage);
  };
}

function setSideNavCollapsed(collapsed: boolean): void {
  inMemoryCollapsed = collapsed;
  if (typeof document !== 'undefined') {
    document.cookie = `${SIDENAV_COLLAPSED_COOKIE_KEY}=${collapsed ? '1' : '0'}; path=/; max-age=31536000; SameSite=Lax`;
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        SIDENAV_COLLAPSED_STORAGE_KEY,
        String(collapsed),
      );
    } catch {
      // Ignore storage write errors
    }
  }
  for (const listener of sideNavListeners) {
    listener();
  }
}

export function AdminShell({
  userEmail,
  activeSection,
  title,
  subtitle,
  headerActions,
  initialSideNavCollapsed = false,
  children,
}: AdminShellProps) {
  const [contextHeaderActions, setContextHeaderActions] =
    useState<ReactNode>(null);
  const isSideNavCollapsed = useSyncExternalStore(
    subscribeSideNavCollapsed,
    readSideNavCollapsed,
    () => initialSideNavCollapsed,
  );
  const resolvedHeaderActions = headerActions ?? contextHeaderActions;

  return (
    <LinkProvider component={AdminRouterLink}>
      <AdminHeaderActionsContext.Provider value={setContextHeaderActions}>
        <AppShell
      height="fill"
      contentPadding={0}
      variant="surface"
      className="fc-admin-shell"
      sideNav={
        <SideNav
          collapsible={{
            isCollapsed: isSideNavCollapsed,
            onCollapsedChange: setSideNavCollapsed,
          }}
          header={
            <SideNavHeading heading="FC Admin" headingHref="/app/dashboard" />
          }
          footer={
            <HStack gap={2} vAlign="center">
              <Avatar name={userEmail} size="sm" tooltip={false} />
              {!isSideNavCollapsed && (
                <Text type="supporting" color="secondary" maxLines={1}>
                  {userEmail}
                </Text>
              )}
            </HStack>
          }
        >
          <SideNavSection title="Management">
            <SideNavItem
              label="Dashboard"
              href="/app/dashboard"
              icon={<LayoutDashboard size={16} />}
              isSelected={activeSection === 'dashboard'}
            />
            <SideNavItem
              label="Bookings"
              href="/app/bookings"
              icon={<CalendarDays size={16} />}
              isSelected={activeSection === 'bookings'}
            />
            <SideNavItem
              label="Customers"
              href="/app/customers"
              icon={<Users size={16} />}
              isSelected={activeSection === 'customers'}
            />
            <SideNavItem
              label="Memberships"
              href="/app/memberships"
              icon={<Award size={16} />}
              isSelected={activeSection === 'memberships'}
            />
            <SideNavItem
              label="Trash"
              href="/app/trash"
              icon={<Trash2 size={16} />}
              isSelected={activeSection === 'trash'}
            />
          </SideNavSection>

          <SideNavSection title="System">
            <SideNavItem
              label="Settings"
              href="/app/settings"
              icon={<Settings size={16} />}
              isSelected={activeSection === 'settings'}
            />
            <SideNavItem
              label="Activity log"
              href="/app/settings/logs"
              icon={<ScrollText size={16} />}
              isSelected={activeSection === 'logs'}
            />
          </SideNavSection>
        </SideNav>
      }
    >
      <VStack width="100%" className="fc-admin-canvas">
        <HStack
          width="100%"
          hAlign="between"
          vAlign="center"
          wrap="wrap"
          gap={4}
          className="fc-topbar"
        >
          <VStack gap={0.5}>
            <Heading level={1}>{title}</Heading>
            {subtitle && (
              <Text type="body" size="sm" color="secondary">
                {subtitle}
              </Text>
            )}
          </VStack>
          {resolvedHeaderActions && (
            <HStack gap={2} vAlign="center" wrap="wrap">
              {resolvedHeaderActions}
            </HStack>
          )}
        </HStack>

        <VStack width="100%" maxWidth={1200} gap={5} className="fc-content">
          {children}
        </VStack>
      </VStack>
        </AppShell>
      </AdminHeaderActionsContext.Provider>
    </LinkProvider>
  );
}
