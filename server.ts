import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadServerEnv } from './src/server/config/env.ts';
import { createCorsMiddleware } from './src/server/middleware/cors.ts';
import { errorHandler, notFoundApiHandler } from './src/server/middleware/errorHandler.ts';
import { attachWebSocketEngine } from './src/server/realtime/wsServer.ts';
import { apiRouter } from './src/server/routes/index.ts';
import { getJwtSecret, provisionAdminFromEnv } from './src/server/services/auth.ts';
import { startDemoSimulator } from './src/server/services/simulator.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  const env = loadServerEnv();

  // Fail fast in production if JWT_SECRET is missing; initialize ephemeral key once in dev.
  getJwtSecret();

  // Optionally provision ADMIN account strictly from server-side env vars.
  await provisionAdminFromEnv();

  const app = express();

  app.disable('x-powered-by');
  app.use(createCorsMiddleware(env.allowedOrigins));
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', apiRouter);
  app.use('/api', notFoundApiHandler);

  if (env.isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');

    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res, next) => {
        if (!fs.existsSync(indexHtmlPath)) {
          next();
          return;
        }
        res.sendFile(indexHtmlPath);
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use(errorHandler);

  const httpServer = http.createServer(app);
  httpServer.on('error', (err) => {
    console.error('HTTP server error:', err.message);
  });
  await attachWebSocketEngine(httpServer);

  // Ensure always-live demo match exists and resume continuous 3-second simulator.
  await startDemoSimulator(3000);

  httpServer.listen(env.port, '0.0.0.0', () => {
    console.log(`Krikbuzz Live HTTP + WebSocket server listening on http://0.0.0.0:${env.port}`);
  });
}

startServer().catch((error: unknown) => {
  console.error('Failed to start Krikbuzz Live server:', error);
  process.exit(1);
});
