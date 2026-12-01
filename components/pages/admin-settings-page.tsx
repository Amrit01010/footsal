'use client';

import { useState } from 'react';
import {
  Bell,
  Check,
  KeyRound,
  LogOut,
  Mail,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack } from '@astryxdesign/core/HStack';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
} from '@astryxdesign/core/Table';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import {
  createCourt,
  deleteCourt,
  saveNotificationSettings,
  savePricingSettings,
  updateCourt,
  type CourtRecord,
  type NotificationSettings,
  type PricingConfig,
} from '../../src/lib/admin-server';
import { authClient } from '../../src/lib/auth-client';
import { formatHour } from '../../src/lib/booking-helpers';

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
  const [courts, setCourts] = useState<CourtRecord[]>(initialCourts);
  const [isSavingPricing, setIsSavingPricing] = useState(false);

  const [editingCourtId, setEditingCourtId] = useState<number | 'new' | null>(
    null,
  );
  const [draftName, setDraftName] = useState('');
  const [draftRate, setDraftRate] = useState<number | undefined>(undefined);
  const [draftSubmitted, setDraftSubmitted] = useState(false);
  const [isSubmittingCourt, setIsSubmittingCourt] = useState(false);

  const [courtToDelete, setCourtToDelete] = useState<CourtRecord | null>(null);
  const [isDeletingCourt, setIsDeletingCourt] = useState(false);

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

  const handleSavePricing = async () => {
    setIsSavingPricing(true);
    try {
      const result = await savePricingSettings({
        data: {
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
      showToast({
        body: 'Saved pricing rules.',
        uniqueID: 'pricing-saved',
      });
    } catch {
      showToast({
        body: 'Failed to save pricing rules.',
        type: 'error',
        uniqueID: 'pricing-save-error',
      });
    } finally {
      setIsSavingPricing(false);
    }
  };

  const handleStartAddRow = () => {
    setEditingCourtId('new');
    setDraftName(`Court ${courts.length + 1}`);
    setDraftRate(undefined);
    setDraftSubmitted(false);
  };

  const handleStartEditRow = (court: CourtRecord) => {
    setEditingCourtId(court.id);
    setDraftName(court.name);
    setDraftRate(court.hourly_rate ?? undefined);
    setDraftSubmitted(false);
  };

  const handleCancelRow = () => {
    setEditingCourtId(null);
    setDraftName('');
    setDraftRate(undefined);
    setDraftSubmitted(false);
  };

  const handleSaveRow = async () => {
    setDraftSubmitted(true);
    const trimmedName = draftName.trim();
    if (!trimmedName) {
      showToast({
        body: 'Court name is required.',
        type: 'error',
        uniqueID: 'court-validation',
      });
      return;
    }

    const cleanRate =
      typeof draftRate === 'number' &&
      Number.isFinite(draftRate) &&
      draftRate > 0
        ? Math.round(draftRate)
        : null;

    setIsSubmittingCourt(true);
    try {
      if (editingCourtId === 'new') {
        const result = await createCourt({
          data: { name: trimmedName, hourlyRate: cleanRate },
        });
        setCourts(result.courts);
        handleCancelRow();
        showToast({
          body: `Added court "${trimmedName}".`,
          uniqueID: 'court-created',
        });
      } else if (typeof editingCourtId === 'number') {
        const result = await updateCourt({
          data: { id: editingCourtId, name: trimmedName, hourlyRate: cleanRate },
        });
        setCourts(result.courts);
        handleCancelRow();
        showToast({
          body: `Updated court "${trimmedName}".`,
          uniqueID: 'court-updated',
        });
      }
    } catch (error) {
      showToast({
        body:
          error instanceof Error ? error.message : 'Failed to save court.',
        type: 'error',
        uniqueID: 'court-save-error',
      });
    } finally {
      setIsSubmittingCourt(false);
    }
  };

  const handleRequestDelete = (court: CourtRecord) => {
    const activeBookings = court.booking_count ?? 0;
    if (activeBookings > 0) {
      showToast({
        body: `Cannot delete "${court.name}" because it has ${activeBookings} active booking${activeBookings === 1 ? '' : 's'}.`,
        type: 'error',
        uniqueID: 'court-delete-restricted',
      });
      return;
    }
    if (courts.length <= 1) {
      showToast({
        body: 'At least one active court is required.',
        type: 'error',
        uniqueID: 'court-delete-last',
      });
      return;
    }
    setCourtToDelete(court);
  };

  const handleConfirmDelete = async () => {
    if (!courtToDelete) return;
    setIsDeletingCourt(true);
    try {
      const result = await deleteCourt({ data: { id: courtToDelete.id } });
      setCourts(result.courts);
      showToast({
        body: `Deleted court "${courtToDelete.name}".`,
        uniqueID: 'court-deleted',
      });
      setCourtToDelete(null);
    } catch (error) {
      showToast({
        body:
          error instanceof Error ? error.message : 'Failed to delete court.',
        type: 'error',
        uniqueID: 'court-delete-error',
      });
    } finally {
      setIsDeletingCourt(false);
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

            <HStack hAlign="end" width="100%">
              <Button
                label="Save pricing"
                variant="primary"
                isLoading={isSavingPricing}
                onClick={handleSavePricing}
              />
            </HStack>
          </VStack>
        </Card>

        <Card padding={6} width="100%" className="fc-stat-card">
          <VStack gap={4} width="100%">
            <HStack
              hAlign="between"
              vAlign="center"
              wrap="wrap"
              gap={3}
              width="100%"
            >
              <VStack gap={1}>
                <Heading level={3}>Courts</Heading>
                <Text type="supporting" color="secondary">
                  Manage active courts, names, and optional per-court hourly
                  overrides.
                </Text>
              </VStack>
              <Badge
                variant="info"
                label={`Active courts: ${courts.length} / 12`}
              />
            </HStack>

            <div style={{ width: '100%', overflowX: 'auto' }}>
              <Table density="spacious" dividers="grid">
                <TableHeader>
                  <TableRow>
                    <TableHeaderCell>#</TableHeaderCell>
                    <TableHeaderCell>Court Name</TableHeaderCell>
                    <TableHeaderCell>Override (NPR/hr)</TableHeaderCell>
                    <TableHeaderCell>Bookings</TableHeaderCell>
                    <TableHeaderCell>Actions</TableHeaderCell>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {courts.map((court, index) => {
                    const isEditing = editingCourtId === court.id;
                    const bookingCount = court.booking_count ?? 0;
                    const isLockedByBookings = bookingCount > 0;
                    const isLastCourt = courts.length <= 1;

                    return (
                      <TableRow key={court.id}>
                        <TableCell>
                          <Text type="supporting" color="secondary">
                            {index + 1}
                          </Text>
                        </TableCell>
                        <TableCell>
                          {isEditing ? (
                            <TextInput
                              label={`Court ${index + 1} name`}
                              isLabelHidden
                              value={draftName}
                              onChange={setDraftName}
                              placeholder={`Court ${index + 1}`}
                              isRequired
                              status={
                                draftSubmitted && !draftName.trim()
                                  ? {
                                      type: 'error',
                                      message: 'Court name is required.',
                                    }
                                  : undefined
                              }
                              width="100%"
                            />
                          ) : (
                            <Text weight="medium">{court.name}</Text>
                          )}
                        </TableCell>
                        <TableCell>
                          {isEditing ? (
                            <NumberInput
                              label="Court override (NPR/hr)"
                              isLabelHidden
                              placeholder="Use default"
                              value={draftRate}
                              onChange={(value) =>
                                setDraftRate(
                                  typeof value === 'number' &&
                                    Number.isFinite(value) &&
                                    value > 0
                                    ? value
                                    : undefined,
                                )
                              }
                              min={100}
                              step={100}
                              hasClear
                              isIntegerOnly
                              width={170}
                            />
                          ) : (
                            <Text
                              type="supporting"
                              color={
                                court.hourly_rate ? 'primary' : 'secondary'
                              }
                            >
                              {court.hourly_rate
                                ? `NPR ${court.hourly_rate.toLocaleString()}`
                                : 'Use default'}
                            </Text>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={isLockedByBookings ? 'warning' : 'neutral'}
                            label={`${bookingCount} ${bookingCount === 1 ? 'booking' : 'bookings'}`}
                          />
                        </TableCell>
                        <TableCell>
                          {isEditing ? (
                            <HStack gap={1} vAlign="center">
                              <Button
                                label="Save court"
                                isIconOnly
                                icon={<Check size={15} />}
                                variant="primary"
                                size="sm"
                                isLoading={isSubmittingCourt}
                                onClick={handleSaveRow}
                              />
                              <Button
                                label="Cancel edit"
                                isIconOnly
                                icon={<X size={15} />}
                                variant="secondary"
                                size="sm"
                                isDisabled={isSubmittingCourt}
                                onClick={handleCancelRow}
                              />
                            </HStack>
                          ) : (
                            <HStack gap={1} vAlign="center">
                              <Button
                                label={`Edit ${court.name}`}
                                isIconOnly
                                icon={<Pencil size={15} />}
                                variant="secondary"
                                size="sm"
                                isDisabled={editingCourtId !== null}
                                onClick={() => handleStartEditRow(court)}
                              />
                              <span
                                title={
                                  isLockedByBookings
                                    ? `Cannot delete: ${bookingCount} active booking${bookingCount === 1 ? '' : 's'}`
                                    : isLastCourt
                                      ? 'At least one active court is required'
                                      : `Delete ${court.name}`
                                }
                              >
                                <Button
                                  label={`Delete ${court.name}`}
                                  isIconOnly
                                  icon={<Trash2 size={15} />}
                                  variant="secondary"
                                  size="sm"
                                  isDisabled={
                                    isLockedByBookings ||
                                    isLastCourt ||
                                    editingCourtId !== null
                                  }
                                  onClick={() => handleRequestDelete(court)}
                                />
                              </span>
                            </HStack>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}

                  {editingCourtId === 'new' && (
                    <TableRow>
                      <TableCell>
                        <Text type="supporting" color="secondary">
                          {courts.length + 1}
                        </Text>
                      </TableCell>
                      <TableCell>
                        <TextInput
                          label="New court name"
                          isLabelHidden
                          value={draftName}
                          onChange={setDraftName}
                          placeholder={`Court ${courts.length + 1}`}
                          isRequired
                          status={
                            draftSubmitted && !draftName.trim()
                              ? {
                                  type: 'error',
                                  message: 'Court name is required.',
                                }
                              : undefined
                          }
                          width="100%"
                        />
                      </TableCell>
                      <TableCell>
                        <NumberInput
                          label="New court override (NPR/hr)"
                          isLabelHidden
                          placeholder="Use default"
                          value={draftRate}
                          onChange={(value) =>
                            setDraftRate(
                              typeof value === 'number' &&
                                Number.isFinite(value) &&
                                value > 0
                                ? value
                                : undefined,
                            )
                          }
                          min={100}
                          step={100}
                          hasClear
                          isIntegerOnly
                          width={170}
                        />
                      </TableCell>
                      <TableCell>
                        <Badge variant="neutral" label="0 bookings" />
                      </TableCell>
                      <TableCell>
                        <HStack gap={1} vAlign="center">
                          <Button
                            label="Save new court"
                            isIconOnly
                            icon={<Check size={15} />}
                            variant="primary"
                            size="sm"
                            isLoading={isSubmittingCourt}
                            onClick={handleSaveRow}
                          />
                          <Button
                            label="Cancel new court"
                            isIconOnly
                            icon={<X size={15} />}
                            variant="secondary"
                            size="sm"
                            isDisabled={isSubmittingCourt}
                            onClick={handleCancelRow}
                          />
                        </HStack>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>

            <HStack
              hAlign="between"
              vAlign="center"
              wrap="wrap"
              gap={2}
              width="100%"
            >
              <Button
                label="Add Row"
                icon={<Plus size={15} />}
                variant="secondary"
                size="sm"
                isDisabled={courts.length >= 12 || editingCourtId !== null}
                onClick={handleStartAddRow}
              />
              <Text type="supporting" color="secondary">
                Courts with active bookings cannot be deleted.
              </Text>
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
        <VStack gap={4} width="100%">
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
      <Dialog
        isOpen={courtToDelete !== null}
        onOpenChange={(open) => {
          if (!open && !isDeletingCourt) setCourtToDelete(null);
        }}
        purpose="form"
        padding={6}
        width={420}
      >
        <VStack gap={4} width="100%">
          <DialogHeader
            title="Delete court"
            subtitle={
              courtToDelete
                ? `Are you sure you want to delete "${courtToDelete.name}"?`
                : ''
            }
            onOpenChange={(open) => {
              if (!open && !isDeletingCourt) setCourtToDelete(null);
            }}
          />
          <Text type="supporting" color="secondary">
            This court has no active bookings and will be removed from the
            schedule.
          </Text>
          <HStack gap={2} hAlign="end" width="100%">
            <Button
              label="Cancel"
              variant="secondary"
              isDisabled={isDeletingCourt}
              onClick={() => setCourtToDelete(null)}
            />
            <Button
              label="Delete court"
              variant="destructive"
              isLoading={isDeletingCourt}
              onClick={handleConfirmDelete}
            />
          </HStack>
        </VStack>
      </Dialog>
    </>
  );
}
