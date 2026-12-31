import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Database } from '../../config/database';
import { Site } from '../../generated/prisma/enums';
import { Errors } from '../../utils/errors';
import { emailText, optionalText, parse, requiredText } from '../../utils/validate';
import type { FileStore } from '../files/file-store';
import { resumeType } from '../files/resume';

const siteQuery = z.object({ site: z.enum(Site) });

const listFields = {
  slug: true,
  title: true,
  department: true,
  location: true,
  employmentType: true,
  workplace: true,
  experience: true,
  salary: true,
  summary: true,
  publishedAt: true,
} as const;

const applicationInput = z.object({
  name: requiredText(120),
  email: emailText,
  phone: requiredText(30).regex(/^[+\d][\d\s().-]{5,}$/, 'Enter a valid phone number'),
  location: optionalText(120),
  // http(s) only: the admin panel shows it as a link.
  portfolioUrl: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() ? v.trim() : null),
    z.url({ protocol: /^https?$/, error: 'Enter a full link, starting with https://' }).max(300).nullable(),
  ),
  coverLetter: optionalText(4_000),
  /** Hidden from people; only bots fill it in. */
  website: z.string().optional(),
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 20, fieldSize: 20_000 },
  defParamCharset: 'utf8',
}).single('resume');

/** What the two websites call. No sign-in; only OPEN jobs are visible. */
export function publicRoutes(db: Database, files: FileStore, applyLimiter: RequestHandler): Router {
  const router = Router();

  const openJob = async (site: Site, slug: string) => {
    const job = await db.job.findUnique({ where: { site_slug: { site, slug } } });
    if (job?.status !== 'OPEN') throw Errors.notFound('Job');
    return job;
  };

  router.get('/jobs', async (req, res) => {
    const { site } = parse(siteQuery, req.query);
    const jobs = await db.job.findMany({ where: { site, status: 'OPEN' }, select: listFields, orderBy: { publishedAt: 'desc' } });
    res.json({ data: jobs });
  });

  router.get('/jobs/:slug', async (req, res) => {
    const { site } = parse(siteQuery, req.query);
    const j = await openJob(site, req.params.slug);
    res.json({
      data: {
        slug: j.slug,
        title: j.title,
        department: j.department,
        location: j.location,
        employmentType: j.employmentType,
        workplace: j.workplace,
        experience: j.experience,
        salary: j.salary,
        summary: j.summary,
        publishedAt: j.publishedAt,
        description: j.description,
        requirements: j.requirements,
      },
    });
  });

  router.post('/jobs/:slug/apply', applyLimiter, upload, async (req, res) => {
    const { site } = parse(siteQuery, req.query);
    const { website, ...input } = parse(applicationInput, req.body);
    if (website) {
      res.status(201).json({ data: null }); // a bot: pretend it worked
      return;
    }
    if (!req.file) throw Errors.validation({ resume: 'Attach your resume' });
    const type = resumeType(req.file.originalname, req.file.buffer);
    if (!type) throw Errors.validation({ resume: 'Attach a PDF or Word file' });

    const job = await openJob(site, String(req.params['slug']));
    const already = () => Errors.conflict('You have already applied for this job with this email address.');
    if (await db.application.findUnique({ where: { jobId_email: { jobId: job.id, email: input.email } } })) throw already();

    const resumeKey = `resumes/${job.id}/${randomUUID()}${type.ext}`;
    await files.put(resumeKey, req.file.buffer);
    try {
      await db.application.create({
        data: {
          ...input,
          jobId: job.id,
          resumeKey,
          resumeName: req.file.originalname.slice(-200),
          resumeMime: type.mime,
          events: { create: { kind: 'APPLIED', toStage: 'NEW' } },
        },
      });
    } catch (err) {
      await files.remove(resumeKey);
      throw (err as { code?: string }).code === 'P2002' ? already() : err;
    }
    res.status(201).json({ data: null });
  });

  return router;
}
