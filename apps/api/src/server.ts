import { serve } from '@hono/node-server';
import { buildServerApp } from './boot.js';

serve({ fetch: buildServerApp(process.env).fetch, port: Number(process.env.PORT ?? 8080) });
