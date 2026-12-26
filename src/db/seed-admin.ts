import 'dotenv/config';
import { hashPassword } from '../server/services/auth.ts';
import { promoteUserToAdminByEmail, upsertAdminUser } from './users.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const promoteExisting = args.includes('--promote-existing');
  const email = process.env['ADMIN_EMAIL']?.trim().toLowerCase();
  const password = process.env['ADMIN_PASSWORD'];
  const name = process.env['ADMIN_NAME']?.trim() || 'Match Admin';

  if (!email) {
    console.error('ADMIN_EMAIL must be set to create or promote an admin account.');
    process.exit(1);
  }

  if (promoteExisting) {
    const promoted = await promoteUserToAdminByEmail(email);
    if (!promoted) {
      console.error(
        `No existing account found for ${email}. Provide ADMIN_PASSWORD (min 10 chars) without --promote-existing to create one.`,
      );
      process.exit(1);
    }
    console.log(`Promoted existing account to ADMIN: ${promoted.email} (id: ${promoted.id})`);
    process.exit(0);
  }

  if (!password) {
    console.error(
      'ADMIN_PASSWORD must be set to create or update an admin account (or pass --promote-existing to promote an existing account without changing its password).',
    );
    process.exit(1);
  }

  if (password.length < 10) {
    console.error('ADMIN_PASSWORD must be at least 10 characters long.');
    process.exit(1);
  }

  const passwordHash = await hashPassword(password);
  const admin = await upsertAdminUser({ name, email, passwordHash });
  console.log(`Provisioned ADMIN account: ${admin.email} (id: ${admin.id})`);
  process.exit(0);
}

main().catch((error: unknown) => {
  console.error('Admin seed failed:', error instanceof Error ? error.message : 'Unknown error');
  process.exit(1);
});
