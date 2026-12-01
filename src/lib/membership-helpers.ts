import {
  PAYMENT_METHOD_OPTIONS,
  type PaymentMethod,
} from './payment-constraints';

export type MembershipPaymentMethod = PaymentMethod;
export type MembershipPaymentStatus = 'paid' | 'unpaid';
export type MembershipPaymentKind = 'initial' | 'renewal';
export type MembershipHourEventType =
  | 'added'
  | 'renewed'
  | 'used'
  | 'returned'
  | 'expired'
  | 'cancelled';
export type MembershipLifecycleStatus = 'active' | 'expiring_soon' | 'expired';

export const MEMBERSHIP_PAYMENT_METHOD_OPTIONS = PAYMENT_METHOD_OPTIONS;

export interface MembershipPlanRecord {
  id: number;
  name: string;
  price_npr: number;
  included_hours: number;
  validity_days: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MembershipRecord {
  id: number;
  member_name: string;
  contact_person: string;
  phone: string;
  plan_id: number | null;
  plan_name: string;
  plan_price_npr: number;
  plan_included_hours: number;
  plan_validity_days: number;
  start_date: string;
  expiry_date: string;
  hours_remaining: number;
  unpaid_hours: number;
  unpaid_amount_npr: number;
  unpaid_plan_name: string | null;
  unpaid_validity_days: number | null;
  unpaid_kind: MembershipPaymentKind | null;
  is_active: boolean;
  payment_status: MembershipPaymentStatus;
  created_at: string;
  updated_at: string;
}

export interface MembershipPaymentRecord {
  id: number;
  membership_id: number;
  plan_name: string;
  amount_npr: number;
  payment_method: MembershipPaymentMethod;
  payment_reference: string | null;
  kind: MembershipPaymentKind;
  recorded_by: string;
  created_at: string;
}

export interface MembershipHourLedgerRecord {
  id: number;
  membership_id: number;
  booking_id: number | null;
  delta_hours: number;
  balance_after: number;
  event_type: MembershipHourEventType;
  note: string;
  recorded_by: string;
  created_at: string;
}

export function getTodayIsoDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getUsableMembershipHours(
  member: Pick<
    MembershipRecord,
    'hours_remaining' | 'unpaid_hours' | 'is_active'
  >,
): number {
  if (!member.is_active) return 0;
  return Math.max(0, member.hours_remaining - (member.unpaid_hours ?? 0));
}

export function getMembershipLifecycleStatus(
  expiryDate: string,
  todayIso: string = getTodayIsoDate(),
): MembershipLifecycleStatus {
  if (expiryDate < todayIso) {
    return 'expired';
  }
  const [ty, tm, td] = todayIso.split('-').map(Number);
  const [ey, em, ed] = expiryDate.split('-').map(Number);
  const todayUtc = Date.UTC(ty, (tm ?? 1) - 1, td ?? 1);
  const expiryUtc = Date.UTC(ey, (em ?? 1) - 1, ed ?? 1);
  const diffDays = Math.floor((expiryUtc - todayUtc) / 86_400_000);
  if (diffDays <= 7) {
    return 'expiring_soon';
  }
  return 'active';
}

export function normalizeMembershipPhone(phone: string): string {
  return phone.trim();
}
