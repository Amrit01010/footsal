'use client';

import { useState } from 'react';
import { Bell, KeyRound, LogOut, Mail } from 'lucide-react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack } from '@astryxdesign/core/HStack';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import {
  saveCourtSettings,
  saveNotificationSettings,
  type CourtRecord,
  type NotificationSettings,
  type PricingConfig,
} from '../../src/lib/admin-server';
import { authClient } from '../../src/lib/auth-client';
import { formatHour } from '../../src/lib/booking-helpers';

interface EditableCourt {
  name: string;
  hourlyRate: number | null;
}

const HOUR_OPTIONS = Array.from({ length: 17 }, (_, i) => 6 + i).map((h) => {
  const f = formatHour(h);
  return { value: String(h), label: `${f.value}:00 ${f.period}` };
});

export interface AdminSettingsPageProps {
  userEmail: string;
  initialPricing: PricingConfig;
  initialCourts: CourtRecord[];
  initialNotifications?: NotificationSettings;
}

export function AdminSettingsPage({
  userEmail,
  initialPricing,
  initialCourts,
  initialNotifications,
}: AdminSettingsPageProps) {
  const showToast = useToast();

  const [hourlyRate, setHourlyRate] = useState<number>(
    initialPricing.hourlyRate,
  );
  const [peakHourlyRate, setPeakHourlyRate] = useState<number>(
    initialPricing.peakHourlyRate,
  );
  const [peakStartHour, setPeakStartHour] = useState<number>(
    initialPricing.peakStartHour,
  );
  const [peakEndHour, setPeakEndHour] = useState<number>(
    initialPricing.peakEndHour,
  );
  const [courts, setCourts] = useState<EditableCourt[]>(
    initialCourts.length > 0
      ? initialCourts.map((c) => ({
          name: c.name,
          hourlyRate: c.hourly_rate ?? null,
        }))
      : [
          { name: 'Court 1', hourlyRate: null },
          { name: 'Court 2', hourlyRate: null },
          { name: 'Court 3', hourlyRate: null },
        ],
  );
  const [isSaving, setIsSaving] = useState(false);
  const [saveSubmitted, setSaveSubmitted] = useState(false);

  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationSettings>(
    initialNotifications ?? {
      confirmBooking: true,
      pregameReminder: true,
      publicRequest: true,
      webhookUrl: '',
    },
  );
  const [draftNotifications, setDraftNotifications] =
    useState<NotificationSettings>(notifications);
  const [isSavingNotifications, setIsSavingNotifications] = useState(false);

  const [isPasswordOpen, setIsPasswordOpen] = useState(false);
  const [isSignOutOpen, setIsSignOutOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [isSendingResetEmail, setIsSendingResetEmail] = useState(false);

  const handleCountChange = (nextCount: number) => {
    const clamped = Math.max(1, Math.min(12, Math.round(nextCount)));
    setCourts((prev) => {
      if (clamped === prev.length) return prev;
      if (clamped < prev.length) return prev.slice(0, clamped);
      const next = [...prev];
      for (let i = prev.length; i < clamped; i++) {
        next.push({ name: `Court ${i + 1}`, hourlyRate: null });
      }
      return next;
    });
  };

  const handleSave = async () => {
    setSaveSubmitted(true);
    const cleaned = courts.map((c) => ({
      name: c.name.trim(),
      hourlyRate: c.hourlyRate,
    }));
    if (cleaned.some((c) => !c.name)) {
      showToast({
        body: 'Every court must have a name.',
        type: 'error',
        uniqueID: 'settings-validation',
      });
      return;
    }

    setIsSaving(true);
    try {
      const result = await saveCourtSettings({
        data: {
          courts: cleaned,
          hourlyRate,
          peakHourlyRate,
          peakStartHour,
          peakEndHour,
        },
      });
      setHourlyRate(result.hourlyRate);
      setPeakHourlyRate(result.pricing.peakHourlyRate);
      setPeakStartHour(result.pricing.peakStartHour);
      setPeakEndHour(result.pricing.peakEndHour);
      setCourts(
        result.courts.map((c) => ({
          name: c.name,
          hourlyRate: c.hourly_rate ?? null,
        })),
      );
      showToast({
        body: `Saved ${result.courts.length} courts & pricing rules.`,
        uniqueID: 'settings-saved',
      });
    } catch {
      showToast({
        body: 'Failed to save court settings.',
        type: 'error',
        uniqueID: 'settings-save-error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenNotifications = () => {
    setDraftNotifications(notifications);
    setIsNotificationsOpen(true);
  };

  const handleSaveNotifications = async () => {
    setIsSavingNotifications(true);
    try {
      const saved = await saveNotificationSettings({
        data: draftNotifications,
      });
      setNotifications(saved);
      setIsNotificationsOpen(false);
      showToast({
        body: 'Saved notification preferences.',
        uniqueID: 'notifications-saved',
      });
    } catch {
      showToast({
        body: 'Could not save notification preferences.',
        type: 'error',
        uniqueID: 'notifications-save-error',
      });
    } finally {
      setIsSavingNotifications(false);
    }
  };

  const handleChangePassword = async () => {
    setPasswordError(null);
    if (!currentPassword) {
      setPasswordError('Enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }

    setIsChangingPassword(true);
    try {
      const { error } = await authClient.changePassword({
        currentPassword,
        newPassword,
        revokeOtherSessions: false,
      });
      if (error) {
        setPasswordError(error.message ?? 'Could not change password.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setIsPasswordOpen(false);
      showToast({
        body: 'Password updated successfully.',
        uniqueID: 'password-changed',
      });
    } catch {
      setPasswordError('Could not update password. Please try again.');
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleSendResetEmail = async () => {
    setIsSendingResetEmail(true);
    try {
      const { error } = await authClient.requestPasswordReset({
        email: userEmail,
        redirectTo: `${window.location.origin}/login`,
      });
      if (error) {
        showToast({
          body: error.message ?? 'Could not send reset email.',
          type: 'error',
          uniqueID: 'password-reset-error',
        });
        return;
      }
      showToast({
        body: `Password reset instructions sent to ${userEmail}.`,
        uniqueID: 'password-reset-sent',
      });
    } catch {
      showToast({
        body: 'Could not send reset email.',
        type: 'error',
        uniqueID: 'password-reset-fail',
      });
    } finally {
      setIsSendingResetEmail(false);
    }
  };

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
    <>
      <VStack gap={6} width="100%" maxWidth={760}>
        <Card padding={6} width="100%" className="fc-stat-card">
          <VStack gap={5}>
            <VStack gap={1}>
              <Heading level={3}>Pricing Rules</Heading>
              <Text type="supporting" color="secondary">
                Booking totals auto-calculate from off-peak, peak, or per-court
                hourly rates.
              </Text>
            </VStack>

            <HStack gap={4} wrap="wrap">
              <NumberInput
                label="Off-peak hourly price"
                value={hourlyRate}
                onChange={setHourlyRate}
                min={100}
                step={100}
                units="NPR"
                isIntegerOnly
                hasNumberSteppers
                width={210}
              />

              <NumberInput
                label="Peak hourly price"
                value={peakHourlyRate}
                onChange={setPeakHourlyRate}
                min={100}
                step={100}
                units="NPR"
                isIntegerOnly
                hasNumberSteppers
                width={210}
              />
            </HStack>

            <HStack gap={4} wrap="wrap">
              <Selector
                label="Peak starts"
                value={String(peakStartHour)}
                onChange={(v) => {
                  if (v) setPeakStartHour(Number(v));
                }}
                options={HOUR_OPTIONS.slice(0, -1)}
                width={210}
              />
              <Selector
                label="Peak ends"
                value={String(peakEndHour)}
                onChange={(v) => {
                  if (v) setPeakEndHour(Number(v));
                }}
                options={HOUR_OPTIONS.slice(1)}
                width={210}
              />
            </HStack>

            <Divider />

            <VStack gap={1}>
              <Heading level={3}>Courts</Heading>
              <Text type="supporting" color="secondary">
                Set the number of active courts, names, and optional per-court
                hourly overrides.
              </Text>
            </VStack>

            <NumberInput
              label="Number of courts"
              description="Between 1 and 12 active courts"
              value={courts.length}
              onChange={handleCountChange}
              min={1}
              max={12}
              step={1}
              isIntegerOnly
              hasNumberSteppers
              width={210}
            />

            <VStack gap={3}>
              {courts.map((court, index) => (
                <HStack key={index} gap={3} wrap="wrap" vAlign="end">
                  <TextInput
                    label={`Court ${index + 1} name`}
                    value={court.name}
                    onChange={(value) =>
                      setCourts((prev) =>
                        prev.map((item, i) =>
                          i === index ? { ...item, name: value } : item,
                        ),
                      )
                    }
                    placeholder={`Court ${index + 1}`}
                    isRequired
                    status={
                      saveSubmitted && !court.name.trim()
                        ? { type: 'error', message: 'Court name is required.' }
                        : undefined
                    }
                    width={280}
                  />
                  <NumberInput
                    label="Court override (NPR/hr)"
                    placeholder="Use default"
                    value={court.hourlyRate ?? undefined}
                    onChange={(value) =>
                      setCourts((prev) =>
                        prev.map((item, i) =>
                          i === index
                            ? {
                                ...item,
                                hourlyRate:
                                  typeof value === 'number' &&
                                  Number.isFinite(value) &&
                                  value > 0
                                    ? value
                                    : null,
                              }
                            : item,
                        ),
                      )
                    }
                    min={100}
                    step={100}
                    hasClear
                    isIntegerOnly
                    width={210}
                  />
                </HStack>
              ))}
            </VStack>

            <HStack hAlign="end">
              <Button
                label="Save settings"
                variant="primary"
                isLoading={isSaving}
                onClick={handleSave}
              />
            </HStack>
          </VStack>
        </Card>

        <Card padding={6} width="100%" className="fc-stat-card">
          <VStack gap={4} width="100%">
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3} width="100%">
              <VStack gap={0.5}>
                <Heading level={3}>Notifications</Heading>
                <Text type="supporting" color="secondary">
                  Booking confirmations, pre-game reminders, and webhook alerts.
                </Text>
              </VStack>
              <Button
                label="Configure notifications"
                icon={<Bell size={16} />}
                variant="secondary"
                onClick={handleOpenNotifications}
              />
            </HStack>

            <Divider />

            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3} width="100%">
              <VStack gap={0.5}>
                <Heading level={3}>Password & Security</Heading>
                <Text type="supporting" color="secondary">
                  Update your password or send a reset link to {userEmail}.
                </Text>
              </VStack>
              <HStack gap={2} wrap="wrap">
                <Button
                  label="Change password"
                  icon={<KeyRound size={16} />}
                  variant="secondary"
                  onClick={() => {
                    setPasswordError(null);
                    setIsPasswordOpen(true);
                  }}
                />
                <Button
                  label="Send reset email"
                  icon={<Mail size={16} />}
                  variant="ghost"
                  isLoading={isSendingResetEmail}
                  onClick={handleSendResetEmail}
                />
              </HStack>
            </HStack>

            <Divider />

            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3} width="100%">
              <VStack gap={0.5}>
                <Heading level={3}>Session</Heading>
                <Text type="supporting" color="secondary">
                  Signed in as {userEmail}.
                </Text>
              </VStack>
              <Button
                label="Sign out"
                icon={<LogOut size={16} />}
                variant="secondary"
                onClick={() => setIsSignOutOpen(true)}
              />
            </HStack>
          </VStack>
        </Card>
      </VStack>

      <Dialog
        isOpen={isNotificationsOpen}
        onOpenChange={(open) => {
          if (!open && !isSavingNotifications) setIsNotificationsOpen(false);
        }}
        purpose="form"
        padding={6}
        width={640}
      >
        <VStack gap={4} width="100%">
          <DialogHeader
            title="Notification preferences"
            subtitle="Choose which booking alerts and reminders are enabled."
            onOpenChange={(open) => {
              if (!open && !isSavingNotifications) setIsNotificationsOpen(false);
            }}
          />

          <VStack gap={3} width="100%">
            <Switch
              label="Booking confirmation alerts"
              description="Log and trigger confirmation reminders when a booking is confirmed."
              value={draftNotifications.confirmBooking}
              onChange={(checked) =>
                setDraftNotifications((prev) => ({
                  ...prev,
                  confirmBooking: checked,
                }))
              }
              labelPosition="start"
              labelSpacing="spread"
              width="100%"
            />
            <Switch
              label="Pre-game reminder alerts"
              description="Enable pre-game WhatsApp / webhook reminders before match time."
              value={draftNotifications.pregameReminder}
              onChange={(checked) =>
                setDraftNotifications((prev) => ({
                  ...prev,
                  pregameReminder: checked,
                }))
              }
              labelPosition="start"
              labelSpacing="spread"
              width="100%"
            />
            <Switch
              label="New public booking alerts"
              description="Notify staff when a customer submits a booking request on /book."
              value={draftNotifications.publicRequest}
              onChange={(checked) =>
                setDraftNotifications((prev) => ({
                  ...prev,
                  publicRequest: checked,
                }))
              }
              labelPosition="start"
              labelSpacing="spread"
              width="100%"
            />
            <TextInput
              label="Webhook URL"
              description="Optional endpoint for WhatsApp/SMS or Slack notifications."
              placeholder="https://hooks.example.com/futsal"
              value={draftNotifications.webhookUrl}
              onChange={(val) =>
                setDraftNotifications((prev) => ({ ...prev, webhookUrl: val }))
              }
              width="100%"
            />
          </VStack>

          <HStack gap={2} hAlign="end" width="100%">
            <Button
              label="Cancel"
              variant="secondary"
              isDisabled={isSavingNotifications}
              onClick={() => setIsNotificationsOpen(false)}
            />
            <Button
              label="Save preferences"
              variant="primary"
              isLoading={isSavingNotifications}
              onClick={handleSaveNotifications}
            />
          </HStack>
        </VStack>
      </Dialog>

      <Dialog
        isOpen={isPasswordOpen}
        onOpenChange={(open) => {
          if (!open && !isChangingPassword) setIsPasswordOpen(false);
        }}
        purpose="form"
        padding={6}
        width={440}
      >
        <VStack gap={4} width="100%">
          <DialogHeader
            title="Change password"
            subtitle={userEmail}
            onOpenChange={(open) => {
              if (!open && !isChangingPassword) setIsPasswordOpen(false);
            }}
          />

          <TextInput
            label="Current password"
            type="password"
            value={currentPassword}
            onChange={(val) => {
              setCurrentPassword(val);
              if (passwordError) setPasswordError(null);
            }}
            isRequired
            width="100%"
          />
          <TextInput
            label="New password"
            type="password"
            description="Minimum 8 characters"
            value={newPassword}
            onChange={(val) => {
              setNewPassword(val);
              if (passwordError) setPasswordError(null);
            }}
            isRequired
            width="100%"
          />
          <TextInput
            label="Confirm new password"
            type="password"
            value={confirmPassword}
            onChange={(val) => {
              setConfirmPassword(val);
              if (passwordError) setPasswordError(null);
            }}
            isRequired
            width="100%"
          />

          {passwordError && (
            <Banner status="error" container="card" title={passwordError} />
          )}

          <HStack gap={2} hAlign="end" width="100%">
            <Button
              label="Cancel"
              variant="secondary"
              isDisabled={isChangingPassword}
              onClick={() => setIsPasswordOpen(false)}
            />
            <Button
              label="Update password"
              variant="primary"
              isLoading={isChangingPassword}
              onClick={handleChangePassword}
            />
          </HStack>
        </VStack>
      </Dialog>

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
    </>
  );
}
