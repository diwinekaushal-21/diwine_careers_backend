import { Router } from 'express';
import { z } from 'zod';
import type { Database } from '../../config/database';
import { EmploymentType, JobStatus, Site, Workplace } from '../../generated/prisma/enums';
import { Errors } from '../../utils/errors';
import { idParam, optionalText, parse, requiredText } from '../../utils/validate';

const jobInput = z.object({
  site: z.enum(Site),
  title: requiredText(120),
  department: requiredText(80),
  location: requiredText(120),
  employmentType: z.enum(EmploymentType),
  workplace: z.enum(Workplace),
  experience: optionalText(80),
  salary: optionalText(80),
  summary: requiredText(300),
  description: requiredText(10_000),
  requirements: requiredText(5_000),
  status: z.enum(JobStatus),
});

function slugify(title: string): string {
  const slug = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug.slice(0, 80) || 'job';
}

/** The title as a URL name, numbered when the site already has one. */
async function freeSlug(db: Database, site: Site, title: string): Promise<string> {
  const base = slugify(title);
  const taken = new Set(
    (await db.job.findMany({ where: { site, slug: { startsWith: base } }, select: { slug: true } })).map((j) => j.slug),
  );
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

export function adminJobRoutes(db: Database): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const q = parse(z.object({ site: z.enum(Site).optional(), status: z.enum(JobStatus).optional() }), req.query);
    const jobs = await db.job.findMany({
      where: { ...(q.site && { site: q.site }), ...(q.status && { status: q.status }) },
      include: { _count: { select: { applications: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ data: jobs });
  });

  router.post('/', async (req, res) => {
    const input = parse(jobInput, req.body);
    const job = await db.job.create({
      data: {
        ...input,
        slug: await freeSlug(db, input.site, input.title),
        publishedAt: input.status === 'OPEN' ? new Date() : null,
      },
    });
    res.status(201).json({ data: job });
  });

  router.get('/:id', async (req, res) => {
    const job = await db.job.findUnique({
      where: { id: idParam(req.params.id, 'Job') },
      include: { _count: { select: { applications: true } } },
    });
    if (!job) throw Errors.notFound('Job');
    res.json({ data: job });
  });

  // The slug stays as it was, so links already shared keep working.
  router.put('/:id', async (req, res) => {
    const id = idParam(req.params.id, 'Job');
    const input = parse(jobInput, req.body);
    const job = await db.job.findUnique({ where: { id } });
    if (!job) throw Errors.notFound('Job');
    if (input.site !== job.site) throw Errors.validation({ site: 'The website cannot be changed. Create a new job instead.' });
    const updated = await db.job.update({
      where: { id },
      data: { ...input, publishedAt: job.publishedAt ?? (input.status === 'OPEN' ? new Date() : null) },
    });
    res.json({ data: updated });
  });

  router.delete('/:id', async (req, res) => {
    const id = idParam(req.params.id, 'Job');
    // One statement, so an application arriving at the same moment is never lost.
    const { count } = await db.job.deleteMany({ where: { id, applications: { none: {} } } });
    if (count === 0) {
      if (await db.job.findUnique({ where: { id } })) throw Errors.conflict('This job has applications. Close it instead of deleting it.');
      throw Errors.notFound('Job');
    }
    res.json({ data: null });
  });

  return router;
}
