import { createAuthClient } from '@neon/auth';
import { BetterAuthReactAdapter } from '@neon/auth/react/adapters';

const neonAuthUrl =
  typeof window !== 'undefined'
    ? `${window.location.origin}/api/auth`
    : import.meta.env.PUBLIC_NEON_AUTH_URL;

if (!neonAuthUrl) {
  throw new Error('PUBLIC_NEON_AUTH_URL is not set');
}

export const authClient = createAuthClient(neonAuthUrl, {
  adapter: BetterAuthReactAdapter(),
});
