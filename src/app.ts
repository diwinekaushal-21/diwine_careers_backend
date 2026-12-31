import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Database } from './config/database';
import type { Env } from './config/env';
import { errorHandler } from './middleware/error.middleware';
import { applicationRoutes, statsRoute } from './modules/applications/applications';
import { authRoutes, requireUser } from './modules/auth/auth';
import { adminJobRoutes } from './modules/jobs/jobs';
import { SiteApis } from './modules/sites/sites';
import { Errors } from './utils/errors';

export function createApp({ env, db }: { env: Env; db: Database }): Express {
  const app = express();
  // nginx and the admin panel run on the same machine; only they may say who the real client is.
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.use(helmet());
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

  app.use('/api/auth', authRoutes(db, env, limiter(15 * 60_000, 10, true)));

  const sites = new SiteApis(env);
  const admin = express.Router();
  admin.use(requireUser(db, env));
  admin.use('/jobs', adminJobRoutes(sites));
  admin.use('/applications', applicationRoutes(sites));
  admin.use('/stats', statsRoute(sites));
  app.use('/api/admin', admin);

  app.use(() => {
    throw Errors.notFound('Route');
  });
  app.use(errorHandler);
  return app;
}
