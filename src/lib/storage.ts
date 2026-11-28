import { Files } from 'files-sdk';
import { neon } from 'files-sdk/neon';
import { ensureServerEnv } from './env';

ensureServerEnv();

export const assetsBucket = new Files({
  adapter: neon({ bucket: 'assets' }),
});
