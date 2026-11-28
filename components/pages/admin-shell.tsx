'use client';

import { useState, type ReactNode } from 'react';
import {
  CalendarDays,
  LayoutDashboard,
  ScrollText,
  Settings,
  Trash2,
  Users,
} from 'lucide-react';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import {
  SideNav,
  SideNavHeading,
  SideNavItem,
  SideNavSection,
} from '@astryxdesign/core/SideNav';
import { Heading, Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { authClient } from '../../src/lib/auth-client';

export type AdminSection =
  | 'dashboard'
  | 'bookings'
  | 'customers'
  | 'trash'
  | 'settings'
  | 'logs';

interface AdminShellProps {
  userEmail: string;
  activeSection: AdminSection;
  title: string;
  subtitle?: string;
  headerActions?: ReactNode;
  children: ReactNode;
}

export function AdminShell({
  userEmail,
  activeSection,
  title,
  subtitle,
  headerActions,
  children,
}: AdminShellProps) {
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isSignOutOpen, setIsSignOutOpen] = useState(false);

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await authClient.signOut();
      window.location.href = '/login';
    } finally {
      setIsSigningOut(false);
    }
  };

  return (
    <AppShell
      height="fill"
      contentPadding={0}
      variant="surface"
      className="fc-admin-shell"
      sideNav={
        <SideNav
          collapsible
          header={
            <SideNavHeading heading="FC Admin" headingHref="/app/dashboard" />
          }
          footer={
            <VStack gap={2} width="100%">
              <HStack gap={2} vAlign="center">
                <Avatar name={userEmail} size="sm" tooltip={false} />
                <Text type="supporting" color="secondary" maxLines={1}>
                  {userEmail}
                </Text>
              </HStack>
              <Button
                label="Sign out"
                variant="secondary"
                size="sm"
                onClick={() => setIsSignOutOpen(true)}
              />
            </VStack>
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
          {headerActions && (
            <HStack gap={2} vAlign="center" wrap="wrap">
              {headerActions}
            </HStack>
          )}
        </HStack>

        <VStack width="100%" maxWidth={1200} gap={5} className="fc-content">
          {children}
        </VStack>
      </VStack>

      <Dialog
        isOpen={isSignOutOpen}
        onOpenChange={(open) => {
          if (!open && !isSigningOut) setIsSignOutOpen(false);
        }}
        purpose="form"
        padding={6}
        width={400}
      >
        <VStack gap={4}>
          <DialogHeader
            title="Sign out"
            subtitle={`Sign out of ${userEmail}?`}
            onOpenChange={(open) => {
              if (!open && !isSigningOut) setIsSignOutOpen(false);
            }}
          />
          <Text type="supporting" color="secondary">
            You will need to sign in again to access the admin dashboard.
          </Text>
          <HStack gap={2} hAlign="end" width="100%">
            <Button
              label="Cancel"
              variant="secondary"
              isDisabled={isSigningOut}
              onClick={() => setIsSignOutOpen(false)}
            />
            <Button
              label="Sign out"
              variant="destructive"
              isLoading={isSigningOut}
              onClick={handleSignOut}
            />
          </HStack>
        </VStack>
      </Dialog>
    </AppShell>
  );
}
