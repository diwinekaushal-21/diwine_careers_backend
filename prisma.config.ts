import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Prisma 7 keeps the connection URL out of schema.prisma. The CLI (migrate,
// studio) reads it here; the running app builds its own client from validated
// config (see src/config/database.ts).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` (run by npm install) needs no database, so a missing URL is fine there;
  // migrate and studio still fail clearly when it is not set.
  datasource: { url: process.env['DATABASE_URL'] ?? '' },
});
