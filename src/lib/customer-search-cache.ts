import type { CustomerQuickMatch } from './admin-server';

const customerSearchCache = new Map<string, CustomerQuickMatch[]>();

/** Return cached customer quick-search results for a normalized query. */
export function getCachedCustomerSearch(
  query: string,
): CustomerQuickMatch[] | undefined {
  return customerSearchCache.get(query.trim().toLowerCase());
}

/** Store customer quick-search results under a normalized query key. */
export function setCachedCustomerSearch(
  query: string,
  matches: CustomerQuickMatch[],
): void {
  customerSearchCache.set(query.trim().toLowerCase(), matches);
}

/** Clear all cached customer quick-search results after any booking or membership change. */
export function clearCustomerSearchCache(): void {
  customerSearchCache.clear();
}
