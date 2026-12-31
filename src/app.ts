import cors from 'cors';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Database } from './config/database';
import type { Env } from './config/env';
import { errorHandler } from './middleware/error.middleware';
import { applicationRoutes, statsRoute } from './modules/applications/applications';
import { authRoutes, requireUser } from './modules/auth/auth';
import type { FileStore } from './modules/files/file-store';
import { adminJobRoutes } from './modules/jobs/jobs';
import { publicRoutes } from './modules/jobs/public';
import { Errors } from './utils/errors';

export function createApp({ env, db, files }: { env: Env; db: Database; files: FileStore }): Express {
  const app = express();
  // nginx and the admin panel run on the same machine; only they may say who the real client is.
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  // The websites are on other origins and read the public answers.
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(express.json({ limit: '100kb' }));

  const limiter = (windowMs: number, limit: number, skipSuccessfulRequests = false) =>
    rateLimit({
      windowMs,
      limit,
      skipSuccessfulRequests,
      standardHeaders: true,
      legacyHeaders: false,
      skip: () => env.NODE_ENV === 'test',
      handler: () => {
        throw Errors.tooMany();
      },
    });

  app.get('/health', async (_req, res) => {
    await db.$queryRaw`SELECT 1`;
    res.json({ data: 'ok' });
  });

  app.use('/api/public', cors({ origin: env.CORS_ORIGINS }), publicRoutes(db, files, limiter(60 * 60_000, 20)));
  app.use('/api/auth', authRoutes(db, env, limiter(15 * 60_000, 10, true)));

  const admin = express.Router();
  admin.use(requireUser(db, env));
  admin.use('/jobs', adminJobRoutes(db));
  admin.use('/applications', applicationRoutes(db, files));
  admin.use('/stats', statsRoute(db));
  app.use('/api/admin', admin);

  app.use(() => {
    throw Errors.notFound('Route');
  });
  app.use(errorHandler);
  return app;
}
