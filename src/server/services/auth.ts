import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt, { type SignOptions } from 'jsonwebtoken';
import type { UserRole } from '../../db/schema.ts';
import { upsertAdminUser } from '../../db/users.ts';

const BCRYPT_ROUNDS = 12;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let cachedEphemeralSecret: string | null = null;
let warnedEphemeralSecret = false;
let dummyHashPromise: Promise<string> | null = null;

export interface VerifiedTokenPayload {
  userId: string;
  role: UserRole;
}

export class AuthTokenError extends Error {
  public readonly code: 'TOKEN_EXPIRED' | 'TOKEN_INVALID';

  constructor(code: 'TOKEN_EXPIRED' | 'TOKEN_INVALID', message: string) {
    super(message);
    this.name = 'AuthTokenError';
    this.code = code;
  }
}

export function getJwtSecret(): string {
  const envSecret = process.env['JWT_SECRET']?.trim();
  if (envSecret) {
    return envSecret;
  }

  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('JWT_SECRET must be configured in production environment.');
  }

  if (!cachedEphemeralSecret) {
    cachedEphemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  if (!warnedEphemeralSecret) {
    warnedEphemeralSecret = true;
    console.warn(
      'JWT_SECRET is not set; using an ephemeral in-memory signing key for this session. Configure JWT_SECRET in Settings -> Secrets.',
    );
  }
  return cachedEphemeralSecret;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

export async function runDummyPasswordCheck(password: string): Promise<void> {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt.hash(crypto.randomBytes(16).toString('hex'), BCRYPT_ROUNDS);
  }
  const dummyHash = await dummyHashPromise;
  await bcrypt.compare(password, dummyHash);
}

export function signAccessToken(
  user: { id: string; role: UserRole },
  expiresInOverride?: SignOptions['expiresIn'],
): string {
  const configuredExpiry = process.env['JWT_EXPIRES_IN']?.trim();
  const expiresIn = (expiresInOverride ?? configuredExpiry ?? '1h') as SignOptions['expiresIn'];

  return jwt.sign(
    {
      sub: user.id,
      userId: user.id,
      role: user.role,
    },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      expiresIn,
    },
  );
}

export function verifyAccessToken(token: string): VerifiedTokenPayload {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
    });

    if (typeof decoded !== 'object' || decoded === null) {
      throw new AuthTokenError('TOKEN_INVALID', 'Unauthorized: Invalid token payload.');
    }

    const userId =
      typeof (decoded as { userId?: unknown }).userId === 'string'
        ? (decoded as { userId: string }).userId
        : typeof decoded.sub === 'string'
          ? decoded.sub
          : '';
    const role = (decoded as { role?: unknown }).role;

    if (!UUID_REGEX.test(userId) || (role !== 'FAN' && role !== 'ADMIN')) {
      throw new AuthTokenError('TOKEN_INVALID', 'Unauthorized: Invalid token claims.');
    }

    return { userId, role };
  } catch (error) {
    if (error instanceof AuthTokenError) {
      throw error;
    }
    if (error instanceof jwt.TokenExpiredError) {
      throw new AuthTokenError('TOKEN_EXPIRED', 'Session expired. Please sign in again.');
    }
    throw new AuthTokenError('TOKEN_INVALID', 'Unauthorized: Invalid token.');
  }
}

export async function provisionAdminFromEnv(): Promise<void> {
  const email = process.env['ADMIN_EMAIL']?.trim().toLowerCase();
  const password = process.env['ADMIN_PASSWORD'];
  const name = process.env['ADMIN_NAME']?.trim() || 'Match Admin';

  if (!email || !password) {
    return;
  }

  if (password.length < 10) {
    console.warn('Skipping ADMIN provisioning: ADMIN_PASSWORD must be at least 10 characters.');
    return;
  }

  try {
    const passwordHash = await hashPassword(password);
    await upsertAdminUser({ name, email, passwordHash });
    console.log(`Configured ADMIN account verified for ${email}.`);
  } catch (error) {
    console.error(
      'Unable to provision ADMIN account from environment:',
      error instanceof Error ? error.message : 'Unknown error',
    );
  }
}
