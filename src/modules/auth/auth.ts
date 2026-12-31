import bcrypt from 'bcryptjs';
import { Router, type CookieOptions, type Request, type RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { Database } from '../../config/database';
import type { Env } from '../../config/env';
import { Errors } from '../../utils/errors';
import { parse } from '../../utils/validate';

const COOKIE = 'careers_session';
export const BCRYPT_ROUNDS = 12;

// bcrypt reads only the first 72 bytes, so a longer password is refused rather than silently cut.
export const newPassword = z
  .string('Required')
  .min(12, 'At least 12 characters')
  .refine((v) => Buffer.byteLength(v) <= 72, 'Too long');

// The sign-in ID is usually an email, but a plain ID such as "admin" works too.
const loginBody = z.object({
  email: z.string('Required').trim().toLowerCase().min(1, 'Required').max(254),
  password: z.string('Required').min(1, 'Required').max(200),
});

/**
 * A new database starts with this sign-in, so the panel can be opened right after a deploy.
 * The password is in the code, so change it on the Account page. Only done when there are no admins at all,
 * so a restart never brings the old password back.
 */
export const DEFAULT_ADMIN = { email: 'admin', name: 'Admin', password: '123' };

export async function createDefaultAdmin(db: Database): Promise<void> {
  if ((await db.adminUser.count()) > 0) return;
  const { password, ...admin } = DEFAULT_ADMIN;
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  // skipDuplicates: two copies of the backend may start at the same moment.
  const { count } = await db.adminUser.createMany({ data: [{ ...admin, passwordHash }], skipDuplicates: true });
  if (count) console.warn(`Created the default sign-in "${admin.email}". Change its password on the Account page.`);
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: SessionUser;
  }
}

function cookieFrom(req: Request): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return null;
}

/** The signed-in user, re-read on every request so a disabled account or changed password ends its sessions at once. */
export function requireUser(db: Database, env: Env): RequestHandler {
  return async (req, _res, next) => {
    const token = cookieFrom(req);
    if (!token) throw Errors.authRequired();
    let claims: jwt.JwtPayload | string;
    try {
      claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
      throw Errors.authRequired();
    }
    if (typeof claims === 'string' || !claims.sub) throw Errors.authRequired();
    const user = await db.adminUser.findUnique({ where: { id: claims.sub } });
    if (!user?.active || user.sessionVersion !== claims['sv']) throw Errors.authRequired();
    req.user = { id: user.id, email: user.email, name: user.name };
    next();
  };
}

export function authRoutes(db: Database, env: Env, loginLimiter: RequestHandler): Router {
  const router = Router();
  const auth = requireUser(db, env);
  // Strict: the browser never sends it on a request started by another site.
  const cookie: CookieOptions = { httpOnly: true, sameSite: 'strict', secure: env.NODE_ENV === 'production', path: '/' };
  const startSession = (user: { id: string; sessionVersion: number }) => {
    const token = jwt.sign({ sv: user.sessionVersion }, env.JWT_SECRET, {
      algorithm: 'HS256',
      subject: user.id,
      expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    });
    const { exp } = jwt.decode(token) as { exp: number };
    return [COOKIE, token, { ...cookie, expires: new Date(exp * 1000) }] as const;
  };
  // Compared when the email is unknown, so the answer takes as long as for a real account.
  const dummyHash = bcrypt.hashSync('no such account', BCRYPT_ROUNDS);

  router.post('/login', loginLimiter, async (req, res) => {
    const { email, password } = parse(loginBody, req.body);
    const user = await db.adminUser.findUnique({ where: { email } });
    const ok = await bcrypt.compare(password, user?.passwordHash ?? dummyHash);
    if (!user?.active || !ok) throw Errors.invalidCredentials();
    res.cookie(...startSession(user));
    res.json({ data: { id: user.id, email: user.email, name: user.name } });
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(COOKIE, cookie);
    res.json({ data: null });
  });

  router.get('/me', auth, (req, res) => {
    res.json({ data: req.user });
  });

  router.post('/password', loginLimiter, auth, async (req, res) => {
    const body = parse(z.object({ current: z.string('Required').max(200), next: newPassword }), req.body);
    const user = await db.adminUser.findUniqueOrThrow({ where: { id: req.user!.id } });
    if (!(await bcrypt.compare(body.current, user.passwordHash))) throw Errors.validation({ current: 'Wrong password' });
    const updated = await db.adminUser.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(body.next, BCRYPT_ROUNDS), sessionVersion: { increment: 1 } },
    });
    res.cookie(...startSession(updated));
    res.json({ data: null });
  });

  return router;
}
