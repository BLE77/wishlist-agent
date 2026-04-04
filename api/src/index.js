const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.RAILWAY_ENVIRONMENT);

if (!isProduction) {
  await import('dotenv/config');
}

import { serve } from '@hono/node-server';

import { createApp } from './app.js';

const port = Number(process.env.PORT || 8787);
const app = await createApp();
const hostname = process.env.HOST || '0.0.0.0';

serve({ fetch: app.fetch, port, hostname });
console.log(`Wishlist Agent API listening on http://${hostname}:${port}`);
