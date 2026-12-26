import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users, type PublicUser, type UserRecord, type UserRole } from './schema.ts';

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export async function getUserByEmail(email: string): Promise<UserRecord | null> {
  try {
    const normalized = email.trim().toLowerCase();
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, normalized))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database user email lookup failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getUserById(id: string): Promise<UserRecord | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database user lookup failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createUser(input: {
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
}): Promise<PublicUser> {
  try {
    const now = new Date();
    const normalizedEmail = input.email.trim().toLowerCase();
    const result = await db
      .insert(users)
      .values({
        name: input.name.trim(),
        email: normalizedEmail,
        passwordHash: input.passwordHash,
        role: input.role,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const record = result[0];
    if (!record) {
      throw new Error('User record was not returned after insert.');
    }
    return toPublicUser(record);
  } catch (error) {
    // Re-throw Postgres unique violation cleanly so signup handler returns 409.
    const pgCode =
      typeof error === 'object' && error !== null
        ? (error as { code?: string; cause?: { code?: string } }).code ??
          (error as { cause?: { code?: string } }).cause?.code
        : undefined;
    if (pgCode === '23505') {
      const conflictError = new Error('DUPLICATE_EMAIL', { cause: error });
      conflictError.name = 'DuplicateEmailError';
      throw conflictError;
    }

    console.error('Database user creation failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertAdminUser(input: {
  name: string;
  email: string;
  passwordHash: string;
}): Promise<PublicUser> {
  try {
    const now = new Date();
    const normalizedEmail = input.email.trim().toLowerCase();
    const result = await db
      .insert(users)
      .values({
        name: input.name.trim(),
        email: normalizedEmail,
        passwordHash: input.passwordHash,
        role: 'ADMIN',
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: users.email,
        set: {
          name: input.name.trim(),
          passwordHash: input.passwordHash,
          role: 'ADMIN',
          updatedAt: now,
        },
      })
      .returning();

    const record = result[0];
    if (!record) {
      throw new Error('Admin user record was not returned after upsert.');
    }
    return toPublicUser(record);
  } catch (error) {
    console.error('Database admin upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function promoteUserToAdminByEmail(
  email: string,
): Promise<PublicUser | null> {
  try {
    const normalizedEmail = email.trim().toLowerCase();
    const result = await db
      .update(users)
      .set({
        role: 'ADMIN',
        updatedAt: new Date(),
      })
      .where(eq(users.email, normalizedEmail))
      .returning();

    const record = result[0];
    return record ? toPublicUser(record) : null;
  } catch (error) {
    console.error('Database admin promotion failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteUserById(id: string): Promise<void> {
  try {
    await db.delete(users).where(eq(users.id, id));
  } catch (error) {
    console.error('Database user deletion failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
