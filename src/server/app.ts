import express, { type Express } from 'express';
import { createCorsMiddleware } from './middleware/cors.ts';
import { errorHandler, notFoundApiHandler } from './middleware/errorHandler.ts';
import { apiRouter } from './routes/index.ts';

export function createApiApp(allowedOrigins: string[]): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(createCorsMiddleware(allowedOrigins));
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', apiRouter);
  app.use('/api', notFoundApiHandler);
  app.use(errorHandler);

  return app;
}
