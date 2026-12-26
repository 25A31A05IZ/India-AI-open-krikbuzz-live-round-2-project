import { Router, type Request, type Response } from 'express';
import { requireAdmin, requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import { getRealtimeStats } from '../realtime/wsServer.ts';

export const contractRouter = Router();

// Admin authorization verification route
contractRouter.get(
  '/admin/status',
  requireAuth,
  requireAdmin,
  (req: AuthRequest, res: Response) => {
    res.status(200).json({
      authorized: true,
      role: req.authUser?.role ?? 'ADMIN',
      userId: req.authUser?.id,
      email: req.authUser?.email,
    });
  },
);

// Public diagnostic status for WebSocket/Redis scaling mode (no secrets or internals)
contractRouter.get('/realtime/status', (_req: Request, res: Response) => {
  const stats = getRealtimeStats();
  if (!stats) {
    res.status(200).json({
      websocketActive: false,
      totalClients: 0,
      mode: 'single-instance',
      redisConfigured: Boolean(process.env['REDIS_URL']?.trim()),
      redisConnected: false,
    });
    return;
  }
  res.status(200).json({
    websocketActive: true,
    totalClients: stats.totalClients,
    rooms: stats.rooms,
    mode: stats.pubsub.mode,
    redisConfigured: stats.pubsub.redisConfigured,
    redisConnected: stats.pubsub.redisConnected,
  });
});
