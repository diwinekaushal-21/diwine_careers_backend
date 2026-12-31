import 'dotenv/config';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { createDatabase, type Database } from '../src/config/database';
import { loadEnv } from '../src/config/env';
import { createDefaultAdmin } from '../src/modules/auth/auth';

const url = process.env['TEST_DATABASE_URL'] ?? '';
const PASSWORD = 'correct horse battery';
const PDF = Buffer.from('%PDF-1.4 test resume');

/** Stands in for a website's backend. The real ones have their own tests. */
class FakeSite {
  readonly key = randomUUID() + randomUUID();
  acceptedKey = this.key;
  jobs: { id: string; title: string; createdAt: string }[] = [];
  applications: { id: string; createdAt: string; job: { id: string; title: string }; events: { kind: string; author: string | null }[] }[] = [];
  received: unknown[] = [];
  private server!: Server;

  async start() {
    const app = express().use(express.json());
    app.use((req, res, next) => {
      if (req.headers.authorization === `Bearer ${this.acceptedKey}`) next();
      else res.status(401).json({ error: { code: 'KEY_REQUIRED', message: 'A valid API key is required.' } });
    });
    const missing = { error: { code: 'NOT_FOUND', message: 'Not found.' } };
    app.get('/api/internal/jobs', (_req, res) => void res.json({ data: this.jobs }));
    app.post('/api/internal/jobs', (req, res) => {
      if (!req.body.title) return void res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Check', fields: { title: 'Required' } } });
      this.received.push(req.body);
      const job = { ...req.body, id: randomUUID(), createdAt: new Date().toISOString() };
      this.jobs.push(job);
      res.status(201).json({ data: job });
    });
    app.all('/api/internal/jobs/:id', (req, res) => {
      const job = this.jobs.find((j) => j.id === req.params.id);
      if (!job) return void res.status(404).json(missing);
      if (req.method === 'DELETE') this.jobs = this.jobs.filter((j) => j !== job);
      if (req.method === 'PUT') Object.assign(job, req.body);
      res.json({ data: req.method === 'DELETE' ? null : job });
    });
    app.get('/api/internal/applications', (req, res) => {
      const { skip, take } = req.query;
      const items = [...this.applications].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(Number(skip), Number(skip) + Number(take));
      res.json({ data: { items, total: this.applications.length, stages: { NEW: this.applications.length } } });
    });
    app.get('/api/internal/applications/:id', (req, res) => {
      const a = this.applications.find((x) => x.id === req.params.id);
      res.status(a ? 200 : 404).json(a ? { data: a } : missing);
    });
    app.post('/api/internal/applications/:id/:action', (req, res) => {
      this.received.push(req.body);
      res.json({ data: null });
    });
    app.get('/api/internal/applications/:id/resume', (_req, res) => void res.attachment('cv.pdf').type('application/pdf').send(PDF));
    app.get('/api/internal/stats', (_req, res) => void res.json({ data: { openJobs: this.jobs.length, thisWeek: 1, stages: { NEW: 2 } } }));
    await new Promise<void>((done) => (this.server = app.listen(0, '127.0.0.1', () => done())));
  }
  get url() {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  stop() {
    this.server.closeAllConnections();
    return new Promise((done) => this.server.close(done));
  }
  addApplication(minute: number) {
    const a = {
      id: randomUUID(),
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
      job: { id: randomUUID(), title: 'Job' },
      events: [{ kind: 'NOTE', author: 'HR' }, { kind: 'APPLIED', author: null }],
    };
    this.applications.push(a);
    return a;
  }
}

let db: Database;
let codes: FakeSite;
let rey: FakeSite;
let app: ReturnType<typeof createApp>;
let admin: ReturnType<typeof request.agent>;

beforeAll(() => {
  // These tests empty the database, so refuse anything not clearly a test one.
  if (!new URL(url || 'x://missing').pathname.endsWith('_test')) throw new Error('TEST_DATABASE_URL must name a database ending in _test');
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  db = createDatabase(url);
});
afterAll(() => db?.$disconnect());

beforeEach(async () => {
  await db.adminUser.deleteMany();
  await db.adminUser.create({ data: { email: 'hr@example.com', name: 'HR', passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  [codes, rey] = [new FakeSite(), new FakeSite()];
  await Promise.all([codes.start(), rey.start()]);
  app = createApp({
    env: loadEnv({
      NODE_ENV: 'test',
      DATABASE_URL: url,
      JWT_SECRET: 'x'.repeat(40),
      DIWINE_CODE_API_URL: codes.url,
      DIWINE_CODE_API_KEY: codes.key,
      HOUSE_OF_REY_API_URL: rey.url,
      HOUSE_OF_REY_API_KEY: rey.key,
    }),
    db,
  });
  admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: 'HR@example.com', password: PASSWORD }).expect(200);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all([codes.stop(), rey.stop()]);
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

  it('an empty database gets admin / 123, and a restart never undoes a changed password', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const login = (password: string) => request(app).post('/api/auth/login').send({ email: 'admin', password });
    await createDefaultAdmin(db);
    await login('123').expect(401); // another admin exists already

    await db.adminUser.deleteMany();
    await createDefaultAdmin(db);
    const first = request.agent(app);
    await first.post('/api/auth/login').send({ email: 'admin', password: '123' }).expect(200);
    await first.post('/api/auth/password').send({ current: '123', next: 'a brand new password' }).expect(200);

    await createDefaultAdmin(db);
    await login('123').expect(401);
    await login('a brand new password').expect(200);
  });
});

describe('jobs', () => {
  it('creates a job only on the chosen website, and lists both together', async () => {
    const made = await admin.post('/api/admin/jobs').send({ site: 'HOUSE_OF_REY', title: 'Editor' }).expect(201);
    expect(made.body.data.site).toBe('HOUSE_OF_REY');
    expect([codes.received, rey.received]).toEqual([[], [{ title: 'Editor' }]]);
    await admin.post('/api/admin/jobs').send({ site: 'DIWINE_CODE', title: 'Engineer' }).expect(201);

    const all = await admin.get('/api/admin/jobs').expect(200);
    expect(all.body.data.map((j: { title: string; site: string }) => [j.title, j.site]).sort()).toEqual([
      ['Editor', 'HOUSE_OF_REY'],
      ['Engineer', 'DIWINE_CODE'],
    ]);
    const one = await admin.get('/api/admin/jobs?site=DIWINE_CODE').expect(200);
    expect(one.body.data).toHaveLength(1);
  });

  it('passes on the field errors of the website, and asks for a website', async () => {
    const res = await admin.post('/api/admin/jobs').send({ site: 'DIWINE_CODE' }).expect(400);
    expect(res.body.error.fields).toEqual({ title: 'Required' });
    expect((await admin.post('/api/admin/jobs').send({ title: 'x' }).expect(400)).body.error.fields).toHaveProperty('site');
  });

  it('finds a job by its id alone, and never moves it to the other website', async () => {
    const { id } = (await admin.post('/api/admin/jobs').send({ site: 'HOUSE_OF_REY', title: 'Editor' })).body.data;
    expect((await admin.get(`/api/admin/jobs/${id}`).expect(200)).body.data.site).toBe('HOUSE_OF_REY');
    await admin.put(`/api/admin/jobs/${id}`).send({ site: 'HOUSE_OF_REY', title: 'Senior editor' }).expect(200);
    expect(rey.jobs[0]!.title).toBe('Senior editor');
    await admin.put(`/api/admin/jobs/${id}`).send({ site: 'DIWINE_CODE', title: 'Moved' }).expect(400);
    await admin.delete(`/api/admin/jobs/${id}`).expect(200);
    await admin.get(`/api/admin/jobs/${id}`).expect(404);
  });
});

describe('applications', () => {
  it('merges both websites into one list, newest first, across pages', async () => {
    for (let i = 0; i < 40; i++) (i % 4 ? codes : rey).addApplication(i);
    const pages = await Promise.all([1, 2, 3].map((p) => admin.get(`/api/admin/applications?page=${p}`).expect(200)));
    const times = pages.flatMap((p) => p.body.data.items.map((a: { createdAt: string }) => a.createdAt));
    expect(pages.map((p) => p.body.data.items.length)).toEqual([25, 15, 0]);
    expect(times).toEqual([...times].sort().reverse());
    expect(new Set(times).size).toBe(40);
    expect(pages[0]!.body.data).toMatchObject({ total: 40, stages: { NEW: 40 }, pageSize: 25 });

    const second = await admin.get('/api/admin/applications?site=DIWINE_CODE&page=2').expect(200);
    expect(second.body.data.items).toHaveLength(5);
    expect(second.body.data.items[0].job.site).toBe('DIWINE_CODE');
  });

  it('shows one, records the signed-in name, and hands over the resume', async () => {
    const { id } = rey.addApplication(1);
    const one = await admin.get(`/api/admin/applications/${id}`).expect(200);
    expect(one.body.data.job.site).toBe('HOUSE_OF_REY');
    expect(one.body.data.events.map((e: { user: unknown }) => e.user)).toEqual([{ name: 'HR' }, null]);

    await admin.post(`/api/admin/applications/${id}/notes`).send({ note: 'Good', author: 'Somebody else' }).expect(201);
    expect(rey.received).toEqual([{ note: 'Good', author: 'HR' }]);

    const resume = await admin.get(`/api/admin/applications/${id}/resume`).expect(200);
    expect(resume.headers['content-disposition']).toContain('attachment; filename=cv.pdf');
    expect(resume.body).toEqual(PDF);
    await request(app).get(`/api/admin/applications/${id}/resume`).expect(401);
  });

  it('adds up the numbers of both websites', async () => {
    const res = await admin.get('/api/admin/stats').expect(200);
    expect(res.body.data).toEqual({ openJobs: 0, thisWeek: 2, stages: { NEW: 4 } });
  });
});

describe('when a website backend fails', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));

  it('names it when it is down, and the other website keeps working', async () => {
    codes.addApplication(1);
    await rey.stop();
    const res = await admin.get('/api/admin/applications').expect(502);
    expect(res.body.error.message).toContain('House of Rey');
    await admin.get('/api/admin/applications?site=DIWINE_CODE').expect(200);
    await admin.get(`/api/admin/applications/${codes.applications[0]!.id}`).expect(200);
    // It could be on the website that is down, so this is not a "not found".
    await admin.get(`/api/admin/applications/${randomUUID()}`).expect(502);
    await rey.start();
  });

  it('a wrong key does not sign the person out', async () => {
    rey.acceptedKey = 'changed';
    await admin.get('/api/admin/stats').expect(502);
  });
});
