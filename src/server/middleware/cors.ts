import cors, { type CorsOptions } from 'cors';
import type { RequestHandler } from 'express';

export function createCorsMiddleware(allowedOrigins: string[]): RequestHandler {
  const allowSet = new Set(allowedOrigins);

  const options: CorsOptions = {
    origin(origin, callback) {
      // Allow same-origin and server-to-server requests with no Origin header.
      if (!origin) {
        callback(null, true);
        return;
      }

      if (allowSet.has(origin)) {
        callback(null, true);
        return;
      }

      callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
    maxAge: 600,
  };

  return cors(options);
}
