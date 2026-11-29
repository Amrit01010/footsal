export type PaymentMethod = 'cash' | 'fonepay' | 'bank';

export const PAYMENT_REFERENCE_MIN_LENGTH = 5;
export const PAYMENT_REFERENCE_MAX_LENGTH = 10;

export const PAYMENT_METHOD_OPTIONS: Array<{
  value: PaymentMethod;
  label: string;
}> = [
  { value: 'cash', label: 'Cash' },
  { value: 'fonepay', label: 'Fonepay' },
  { value: 'bank', label: 'Bank' },
];

export function formatPaymentMethod(method: string): string {
  if (method === 'fonepay') return 'Fonepay';
  if (method === 'bank') return 'Bank';
  if (method === 'cash') return 'Cash';
  if (method === 'esewa') return 'eSewa';
  if (method === 'khalti') return 'Khalti';
  return method;
}

export function validatePaymentReference(
  method: PaymentMethod,
  reference?: string | null,
  requireReference = true,
): string | null {
  if (method === 'cash' || !requireReference) return null;
  const trimmed = (reference ?? '').trim();
  if (
    trimmed.length < PAYMENT_REFERENCE_MIN_LENGTH ||
    trimmed.length > PAYMENT_REFERENCE_MAX_LENGTH
  ) {
    return `Reference number must be between ${PAYMENT_REFERENCE_MIN_LENGTH} and ${PAYMENT_REFERENCE_MAX_LENGTH} characters.`;
  }
  return null;
}
