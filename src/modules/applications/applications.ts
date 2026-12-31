import { Router } from 'express';
import { z } from 'zod';
import type { Database } from '../../config/database';
import type { Prisma } from '../../generated/prisma/client';
import { JobStatus, Site, Stage } from '../../generated/prisma/enums';
import { Errors } from '../../utils/errors';
import { idParam, parse, requiredText } from '../../utils/validate';
import type { FileStore } from '../files/file-store';

const PAGE_SIZE = 25;

const listQuery = z.object({
  site: z.enum(Site).optional(),
  stage: z.enum(Stage).optional(),
  jobId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

export function applicationRoutes(db: Database, files: FileStore): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query);
    const where: Prisma.ApplicationWhereInput = {
      ...(q.site && { job: { site: q.site } }),
      ...(q.jobId && { jobId: q.jobId }),
      ...(q.q && {
        OR: [
          { name: { contains: q.q, mode: 'insensitive' } },
          { email: { contains: q.q, mode: 'insensitive' } },
          { phone: { contains: q.q } },
        ],
      }),
    };
    const listed = { ...where, ...(q.stage && { stage: q.stage }) };
    const [items, total, byStage] = await Promise.all([
      db.application.findMany({
        where: listed,
        select: {
          id: true, name: true, email: true, phone: true, stage: true, createdAt: true,
          job: { select: { id: true, title: true, site: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      db.application.count({ where: listed }),
      db.application.groupBy({ by: ['stage'], where, _count: true }),
    ]);
    // Counts ignore the stage filter, so the stage tabs always show every number.
    const stages = Object.fromEntries(byStage.map((s) => [s.stage, s._count]));
    res.json({ data: { items, total, page: q.page, pageSize: PAGE_SIZE, stages } });
  });

  router.get('/:id', async (req, res) => {
    const application = await db.application.findUnique({
      where: { id: idParam(req.params.id, 'Application') },
      omit: { resumeKey: true },
      include: {
        job: { select: { id: true, title: true, site: true } },
        events: { orderBy: { createdAt: 'desc' }, include: { user: { select: { name: true } } } },
      },
    });
    if (!application) throw Errors.notFound('Application');
    res.json({ data: application });
  });

  router.post('/:id/stage', async (req, res) => {
    const id = idParam(req.params.id, 'Application');
    // `from` is the stage the person saw: if a colleague moved it meanwhile, nothing is overwritten.
    const { from, to } = parse(z.object({ from: z.enum(Stage), to: z.enum(Stage) }), req.body);
    if (from === to) throw Errors.invalid('The application is already in this stage.');
    await db.$transaction(async (tx) => {
      const { count } = await tx.application.updateMany({ where: { id, stage: from }, data: { stage: to } });
      if (count === 0) {
        if (await tx.application.findUnique({ where: { id } })) throw Errors.conflict('Someone else just moved this application. Reload to see its stage.');
        throw Errors.notFound('Application');
      }
      await tx.applicationEvent.create({
        data: { applicationId: id, userId: req.user!.id, kind: 'STAGE_CHANGED', fromStage: from, toStage: to },
      });
    });
    res.json({ data: null });
  });

  router.post('/:id/notes', async (req, res) => {
    const id = idParam(req.params.id, 'Application');
    const { note } = parse(z.object({ note: requiredText(2_000) }), req.body);
    if (!(await db.application.findUnique({ where: { id }, select: { id: true } }))) throw Errors.notFound('Application');
    await db.applicationEvent.create({ data: { applicationId: id, userId: req.user!.id, kind: 'NOTE', note } });
    res.status(201).json({ data: null });
  });

  router.get('/:id/resume', async (req, res) => {
    const a = await db.application.findUnique({ where: { id: idParam(req.params.id, 'Application') } });
    if (!a) throw Errors.notFound('Application');
    const body = await files.get(a.resumeKey).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') throw Errors.notFound('Resume file');
      throw err;
    });
    // Always a download: an applicant's file is never opened inside the admin panel's own origin.
    res.attachment(a.resumeName).type(a.resumeMime).set('Cache-Control', 'private, no-store').send(body);
  });

  return router;
}

export function statsRoute(db: Database): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const [openJobs, byStage, thisWeek] = await Promise.all([
      db.job.count({ where: { status: JobStatus.OPEN } }),
      db.application.groupBy({ by: ['stage'], _count: true }),
      db.application.count({ where: { createdAt: { gte: weekAgo } } }),
    ]);
    res.json({ data: { openJobs, thisWeek, stages: Object.fromEntries(byStage.map((s) => [s.stage, s._count])) } });
  });
  return router;
}
