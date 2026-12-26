import { Router } from 'express';
import { z } from 'zod';
import { createUser, getUserByEmail, getUserById, toPublicUser } from '../../db/users.ts';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import { validateBody } from '../middleware/validate.ts';
import {
  hashPassword,
  runDummyPasswordCheck,
  signAccessToken,
  verifyPassword,
} from '../services/auth.ts';

export const authRouter = Router();

const signupSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Name must be at least 2 characters.')
    .max(100, 'Name must be 100 characters or fewer.'),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Please provide a valid email address.')
    .max(255, 'Email address is too long.'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be 128 characters or fewer.')
    .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
    .regex(/[0-9]/, 'Password must contain at least one number.'),
});

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Please provide a valid email address.')
    .max(255, 'Email address is too long.'),
  password: z.string().min(1, 'Password is required.').max(128, 'Password is too long.'),
});

authRouter.post('/auth/signup', validateBody(signupSchema), async (req, res, next) => {
  try {
    const { name, email, password } = req.body as z.infer<typeof signupSchema>;

    const existing = await getUserByEmail(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const passwordHash = await hashPassword(password);

    // Every public signup is strictly assigned FAN regardless of any extra request fields.
    const user = await createUser({
      name,
      email,
      passwordHash,
      role: 'FAN',
    });

    const token = signAccessToken({ id: user.id, role: user.role });

    res.status(201).json({
      token,
      user,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'DuplicateEmailError') {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    next(error);
  }
});

authRouter.post('/auth/login', validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body as z.infer<typeof loginSchema>;

    const userRecord = await getUserByEmail(email);
    if (!userRecord) {
      await runDummyPasswordCheck(password);
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const validPassword = await verifyPassword(password, userRecord.passwordHash);
    if (!validPassword) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user = toPublicUser(userRecord);
    const token = signAccessToken({ id: user.id, role: user.role });

    res.status(200).json({
      token,
      user,
    });
  } catch (error) {
    next(error);
  }
});

authRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const userId = req.authUser?.id;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized: Authentication required.' });
      return;
    }

    const userRecord = await getUserById(userId);
    if (!userRecord) {
      res.status(401).json({ error: 'Unauthorized: Account no longer exists.' });
      return;
    }

    res.status(200).json({ user: toPublicUser(userRecord) });
  } catch (error) {
    next(error);
  }
});
