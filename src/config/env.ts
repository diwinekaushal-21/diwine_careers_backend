import { z } from 'zod';

const backendUrl = z.url({ protocol: /^https?$/, error: 'must be an http(s) address' }).transform((v) => v.replace(/\/+$/, ''));
const backendKey = z.string().min(32, 'must be at least 32 characters');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5200),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'must be a postgresql:// connection string'),
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().regex(/^\d+[smhd]$/, 'must look like 30m, 8h or 7d').default('8h'),
  // Each website's own backend, and the key it expects (ADMIN_API_KEY there).
  DIWINE_CODE_API_URL: backendUrl.default('http://localhost:5202'),
  DIWINE_CODE_API_KEY: backendKey,
  HOUSE_OF_REY_API_URL: backendUrl.default('http://localhost:5201'),
  HOUSE_OF_REY_API_KEY: backendKey,
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // An empty value in .env means "not set".
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ''));
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment:\n${lines}`);
  }
  return parsed.data;
}
