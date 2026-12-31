import 'dotenv/config';
import { createApp } from './app';
import { createDatabase } from './config/database';
import { loadEnv } from './config/env';
import { LocalFileStore } from './modules/files/file-store';

const env = loadEnv();
const db = createDatabase(env.DATABASE_URL);
const app = createApp({ env, db, files: new LocalFileStore(env.UPLOAD_DIR) });

const server = app.listen(env.PORT, (err?: Error) => {
  if (err) {
    console.error(`Could not listen on :${env.PORT}`, err);
    process.exit(1);
  }
  console.log(`Careers API on http://localhost:${env.PORT}`);
});

const stop = () => {
  server.close(() => void db.$disconnect().finally(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
