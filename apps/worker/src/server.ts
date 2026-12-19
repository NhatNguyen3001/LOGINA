import { serve } from '@hono/node-server';
import { buildWorkerApp } from './boot.js';

serve({ fetch: buildWorkerApp(process.env).fetch, port: Number(process.env.PORT ?? 8081) });
