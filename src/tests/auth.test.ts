import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../server/app.ts';
import { deleteUserById, getUserByEmail, upsertAdminUser } from '../db/users.ts';
import { getJwtSecret, hashPassword } from '../server/services/auth.ts';

const testSuffix = crypto.randomBytes(6).toString('hex');
const fanEmail = `fan.${testSuffix}@example.test`;
const fanPassword = `StrongFan!${testSuffix}`;
const adminEmail = `admin.${testSuffix}@example.test`;
const adminPassword = `StrongAdmin!${testSuffix}`;

const app = createApiApp(['http://localhost:3000']);

let fanUserId = '';
let fanToken = '';
let adminUserId = '';
let adminToken = '';

beforeAll(async () => {
  // Ensure deterministic JWT secret is initialized for signing test tokens.
  getJwtSecret();

  // Seed a temporary ADMIN account directly in PostgreSQL using bcrypt hashing.
  const adminHash = await hashPassword(adminPassword);
  const admin = await upsertAdminUser({
    name: 'Test Match Admin',
    email: adminEmail,
    passwordHash: adminHash,
  });
  adminUserId = admin.id;
});

afterAll(async () => {
  if (fanUserId) {
    await deleteUserById(fanUserId);
  }
  if (adminUserId) {
    await deleteUserById(adminUserId);
  }
});

describe('Milestone 2 Authentication & RBAC', () => {
  it('0. preserves exact GET /api/health contract', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.text).toBe('{"status":"ok"}');
  });

  it('1. signs up a new user as FAN even if ADMIN role is sent in body', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Test Fan',
      email: fanEmail,
      password: fanPassword,
      role: 'ADMIN',
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toBeDefined();
    expect(res.body.user.email).toBe(fanEmail);
    expect(res.body.user.role).toBe('FAN');
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.password_hash).toBeUndefined();
    expect(res.body.user.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    fanUserId = res.body.user.id;
    fanToken = res.body.token;
  });

  it('2. rejects duplicate email registration with 409', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Duplicate Fan',
      email: fanEmail.toUpperCase(),
      password: fanPassword,
    });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already exists/i);
  });

  it('9. stores bcrypt-hashed password in PostgreSQL (never plaintext)', async () => {
    const dbUser = await getUserByEmail(fanEmail);
    expect(dbUser).not.toBeNull();
    expect(dbUser!.passwordHash).not.toBe(fanPassword);
    expect(dbUser!.passwordHash).toMatch(/^\$2[aby]\$\d{2}\$/);
    const matches = await bcrypt.compare(fanPassword, dbUser!.passwordHash);
    expect(matches).toBe(true);
  });

  it('3. logs in with valid credentials and returns JWT with user id and role', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: fanEmail,
      password: fanPassword,
    });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user.email).toBe(fanEmail);
    expect(res.body.user.role).toBe('FAN');
    expect(res.body.user.passwordHash).toBeUndefined();

    const decoded = jwt.verify(res.body.token, getJwtSecret()) as {
      sub: string;
      userId: string;
      role: string;
    };
    expect(decoded.userId).toBe(fanUserId);
    expect(decoded.role).toBe('FAN');
    fanToken = res.body.token;
  });

  it('4. rejects wrong password with generic 401', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: fanEmail,
      password: 'WrongPassword999!',
    });

    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Invalid email or password.');
  });

  it('5. rejects invalid JWT token with 401', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not.a.valid.jwt');

    expect(res.status).toBe(401);
  });

  it('6. rejects expired JWT token with 401', async () => {
    const expiredToken = jwt.sign(
      { sub: fanUserId, userId: fanUserId, role: 'FAN' },
      getJwtSecret(),
      { algorithm: 'HS256', expiresIn: -10 },
    );

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_EXPIRED');
  });

  it('6b. rejects unauthenticated access to admin endpoints with 401', async () => {
    const statusRes = await request(app).get('/api/admin/status');
    expect(statusRes.status).toBe(401);

    const simRes = await request(app).post('/api/matches/demo/simulate').send({});
    expect(simRes.status).toBe(401);
  });

  it('7. denies FAN access to admin endpoints with 403', async () => {
    const statusRes = await request(app)
      .get('/api/admin/status')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(statusRes.status).toBe(403);
    expect(statusRes.body.error).toBe('Forbidden: Admin access required.');

    const simRes = await request(app)
      .post('/api/matches/1/simulate')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({});
    expect(simRes.status).toBe(403);
    expect(simRes.body.error).toBe('Forbidden: Admin access required.');
  });

  it('8. allows ADMIN access to authorized admin endpoints with verified JWT role', async () => {
    const loginRes = await request(app).post('/api/auth/login').send({
      email: adminEmail,
      password: adminPassword,
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.role).toBe('ADMIN');
    expect(loginRes.body.user.passwordHash).toBeUndefined();
    adminToken = loginRes.body.token;

    const decoded = jwt.verify(adminToken, getJwtSecret()) as {
      sub: string;
      userId: string;
      role: string;
    };
    expect(decoded.userId).toBe(adminUserId);
    expect(decoded.role).toBe('ADMIN');

    const statusRes = await request(app)
      .get('/api/admin/status')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body).toEqual({
      authorized: true,
      role: 'ADMIN',
      userId: adminUserId,
      email: adminEmail,
    });

    // Simulate passes requireAuth + requireAdmin and reaches real match handler (404 for unknown id "1").
    const simRes = await request(app)
      .post('/api/matches/1/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(simRes.status).toBe(404);
  });
});
