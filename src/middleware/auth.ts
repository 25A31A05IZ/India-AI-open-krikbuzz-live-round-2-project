import type { NextFunction, Request, Response } from 'express';
import { getUserById } from '../db/users.ts';
import type { UserRole } from '../db/schema.ts';
import { AuthTokenError, verifyAccessToken } from '../server/services/auth.ts';

export interface AuthenticatedUserContext {
  id: string;
  role: UserRole;
  email?: string;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUserContext;
}

export const requireAuth = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing bearer token.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty bearer token.' });
    return;
  }

  try {
    const verified = verifyAccessToken(token);
    req.authUser = {
      id: verified.userId,
      role: verified.role,
    };
    next();
  } catch (error) {
    if (error instanceof AuthTokenError) {
      res.status(401).json({ error: error.message, code: error.code });
      return;
    }
    res.status(401).json({ error: 'Unauthorized: Invalid token.' });
  }
};

export const requireAdmin = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  if (!req.authUser) {
    res.status(401).json({ error: 'Unauthorized: Authentication required.' });
    return;
  }

  try {
    // Re-check role directly in PostgreSQL so demoted/deleted accounts lose admin access immediately.
    const dbUser = await getUserById(req.authUser.id);
    if (!dbUser || dbUser.role !== 'ADMIN') {
      res.status(403).json({ error: 'Forbidden: Admin access required.' });
      return;
    }
    req.authUser = { id: dbUser.id, role: dbUser.role, email: dbUser.email };
    next();
  } catch (error) {
    console.error('Admin role verification failed:', error);
    res.status(500).json({ error: 'Unable to verify authorization.' });
  }
};
