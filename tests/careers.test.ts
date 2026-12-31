import 'dotenv/config';
import { execSync } from 'node:child_process';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createDatabase, type Database } from '../src/config/database';
import { loadEnv } from '../src/config/env';
import type { FileStore } from '../src/modules/files/file-store';

const url = process.env['TEST_DATABASE_URL'] ?? '';
const PDF = Buffer.from('%PDF-1.4 test resume');
const PASSWORD = 'correct horse battery';

class MemoryFiles implements FileStore {
  readonly objects = new Map<string, Buffer>();
  async put(key: string, body: Buffer) {
    this.objects.set(key, body);
  }
  async get(key: string) {
    return this.objects.get(key)!;
  }
  async remove(key: string) {
    this.objects.delete(key);
  }
}

const jobBody = {
  site: 'DIWINE_CODE',
  title: 'Frontend Engineer',
  department: 'Engineering',
  location: 'Dubai',
  employmentType: 'FULL_TIME',
  workplace: 'HYBRID',
  summary: 'Build interfaces.',
  description: 'You will build interfaces.',
  requirements: 'React\nTypeScript',
  status: 'OPEN',
};

let db: Database;
let files: MemoryFiles;
let app: ReturnType<typeof createApp>;
let admin: ReturnType<typeof request.agent>;

const apply = (fields: Record<string, string> = {}, resume: [Buffer, string] | null = [PDF, 'cv.pdf'], site = 'DIWINE_CODE') => {
  let r = request(app).post(`/api/public/jobs/frontend-engineer/apply?site=${site}`);
  for (const [k, v] of Object.entries({ name: 'Asha', email: 'asha@example.com', phone: '+971 50 123 4567', ...fields })) r = r.field(k, v);
  return resume ? r.attach('resume', resume[0], resume[1]) : r;
};

beforeAll(() => {
  // These tests empty the database, so refuse anything not clearly a test one.
  if (!new URL(url || 'x://missing').pathname.endsWith('_test')) throw new Error('TEST_DATABASE_URL must name a database ending in _test');
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  db = createDatabase(url);
});
afterAll(() => db?.$disconnect());

beforeEach(async () => {
  await db.applicationEvent.deleteMany();
  await db.application.deleteMany();
  await db.job.deleteMany();
  await db.adminUser.deleteMany();
  await db.adminUser.create({ data: { email: 'hr@example.com', name: 'HR', passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  files = new MemoryFiles();
  app = createApp({ env: loadEnv({ NODE_ENV: 'test', DATABASE_URL: url, JWT_SECRET: 'x'.repeat(40) }), db, files });
  admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: 'HR@example.com', password: PASSWORD }).expect(200);
});

describe('sign-in', () => {
  it('refuses a wrong password and every admin route without a session', async () => {
    await request(app).post('/api/auth/login').send({ email: 'hr@example.com', password: 'nope' }).expect(401);
    for (const p of ['jobs', 'applications', 'stats']) await request(app).get(`/api/admin/${p}`).expect(401);
  });

  it('a password change ends other sessions and keeps this one', async () => {
    const other = request.agent(app);
    await other.post('/api/auth/login').send({ email: 'hr@example.com', password: PASSWORD }).expect(200);
    await admin.post('/api/auth/password').send({ current: PASSWORD, next: 'a brand new password' }).expect(200);
    await admin.get('/api/auth/me').expect(200);
    await other.get('/api/auth/me').expect(401);
  });
});

describe('jobs', () => {
  it('shows only open jobs, and only on their own site', async () => {
    await admin.post('/api/admin/jobs').send(jobBody).expect(201);
    await admin.post('/api/admin/jobs').send({ ...jobBody, title: 'Secret', status: 'DRAFT' }).expect(201);
    const mine = await request(app).get('/api/public/jobs?site=DIWINE_CODE').expect(200);
    expect(mine.body.data.map((j: { slug: string }) => j.slug)).toEqual(['frontend-engineer']);
    const other = await request(app).get('/api/public/jobs?site=HOUSE_OF_REY').expect(200);
    expect(other.body.data).toEqual([]);
    await request(app).get('/api/public/jobs/secret?site=DIWINE_CODE').expect(404);
    await request(app).get('/api/public/jobs/frontend-engineer?site=HOUSE_OF_REY').expect(404);
  });

  it('numbers a repeated title and keeps the slug when the title changes', async () => {
    const a = await admin.post('/api/admin/jobs').send(jobBody);
    const b = await admin.post('/api/admin/jobs').send(jobBody);
    expect([a.body.data.slug, b.body.data.slug]).toEqual(['frontend-engineer', 'frontend-engineer-2']);
    const renamed = await admin.put(`/api/admin/jobs/${a.body.data.id}`).send({ ...jobBody, title: 'UI Engineer' }).expect(200);
    expect(renamed.body.data.slug).toBe('frontend-engineer');
  });

  it('names the invalid fields', async () => {
    const res = await admin.post('/api/admin/jobs').send({ ...jobBody, title: ' ', status: 'NOPE' }).expect(400);
    expect(Object.keys(res.body.error.fields).sort()).toEqual(['status', 'title']);
  });
});

describe('applying', () => {
  let jobId: string;
  beforeEach(async () => {
    jobId = (await admin.post('/api/admin/jobs').send(jobBody)).body.data.id;
  });

  it('goes from the website through the stages, with history and the resume', async () => {
    await apply({ portfolioUrl: 'https://asha.dev' }).expect(201);
    const list = await admin.get('/api/admin/applications?q=ASHA').expect(200);
    expect(list.body.data).toMatchObject({ total: 1, stages: { NEW: 1 } });
    const id = list.body.data.items[0].id;

    await admin.post(`/api/admin/applications/${id}/stage`).send({ from: 'NEW', to: 'INTERVIEW' }).expect(200);
    await admin.post(`/api/admin/applications/${id}/stage`).send({ from: 'NEW', to: 'REJECTED' }).expect(409);
    await admin.post(`/api/admin/applications/${id}/notes`).send({ note: 'Strong portfolio' }).expect(201);

    const one = await admin.get(`/api/admin/applications/${id}`).expect(200);
    expect(one.body.data.stage).toBe('INTERVIEW');
    expect(one.body.data.resumeKey).toBeUndefined();
    expect(one.body.data.events.map((e: { kind: string }) => e.kind)).toEqual(['NOTE', 'STAGE_CHANGED', 'APPLIED']);

    const resume = await admin.get(`/api/admin/applications/${id}/resume`).expect(200);
    expect(resume.headers['content-disposition']).toContain('attachment; filename=cv.pdf');
    expect(resume.body).toEqual(PDF);
    await request(app).get(`/api/admin/applications/${id}/resume`).expect(401);
  });

  it('refuses a second application with the same email, and stores no extra file', async () => {
    await apply().expect(201);
    await apply({ email: 'ASHA@example.com' }).expect(409);
    expect(files.objects.size).toBe(1);
  });

  it('refuses bad files and links', async () => {
    expect((await apply({}, null).expect(400)).body.error.fields).toHaveProperty('resume');
    expect((await apply({}, [Buffer.from('MZ not a pdf'), 'cv.pdf']).expect(400)).body.error.fields).toHaveProperty('resume');
    expect((await apply({}, [Buffer.alloc(5 * 1024 * 1024 + 1), 'cv.pdf']).expect(400)).body.error.fields.resume).toContain('5 MB');
    expect((await apply({ portfolioUrl: 'javascript:alert(1)' }).expect(400)).body.error.fields).toHaveProperty('portfolioUrl');
    expect(await db.application.count()).toBe(0);
  });

  it('ignores bots, closed jobs and the wrong site', async () => {
    await apply({ website: 'spam' }).expect(201);
    await apply({}, [PDF, 'cv.pdf'], 'HOUSE_OF_REY').expect(404);
    await admin.put(`/api/admin/jobs/${jobId}`).send({ ...jobBody, status: 'CLOSED' }).expect(200);
    await apply().expect(404);
    expect(await db.application.count()).toBe(0);
  });

  it('deletes a job only while it has no applications', async () => {
    await apply().expect(201);
    await admin.delete(`/api/admin/jobs/${jobId}`).expect(409);
    const spare = (await admin.post('/api/admin/jobs').send(jobBody)).body.data.id;
    await admin.delete(`/api/admin/jobs/${spare}`).expect(200);
  });
});
