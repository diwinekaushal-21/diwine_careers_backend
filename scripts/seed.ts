import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { createDatabase } from '../src/config/database';
import { BCRYPT_ROUNDS, newPassword } from '../src/modules/auth/auth';
import { requiredText } from '../src/utils/validate';

// An email, or a plain ID such as "admin" (sign-in accepts both). Stored in lower case, as sign-in looks it up.
const adminId = requiredText(254).toLowerCase();

// A short password is fine on a developer's own machine, never on a server.
const firstPassword = process.env['NODE_ENV'] === 'development' ? requiredText(72) : newPassword;

/** Creates the first admin sign-in. Running it again never changes an existing account. */
async function main() {
  const input = z
    .object({ SEED_ADMIN_EMAIL: adminId, SEED_ADMIN_NAME: requiredText(120), SEED_ADMIN_PASSWORD: firstPassword })
    .safeParse(process.env);
  if (!input.success) throw new Error(`Set these in .env first:\n${z.prettifyError(input.error)}`);
  const { SEED_ADMIN_EMAIL: email, SEED_ADMIN_NAME: name, SEED_ADMIN_PASSWORD: password } = input.data;

  const db = createDatabase(process.env['DATABASE_URL'] ?? '');
  try {
    if (await db.adminUser.findUnique({ where: { email } })) {
      console.log(`${email} already exists; nothing changed.`);
      return;
    }
    await db.adminUser.create({ data: { email, name, passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS) } });
    console.log(`Created the admin ${email}.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
