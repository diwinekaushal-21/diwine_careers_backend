import { Router } from 'express';
import { z } from 'zod';
import { Errors } from '../../utils/errors';
import { idParam, parse } from '../../utils/validate';
import { SITES, type Site, type SiteApis } from '../sites/sites';

const PAGE_SIZE = 25;
/** The most rows a website's backend gives in one answer. */
const MAX_TAKE = 5_000;

type Counts = Record<string, number>;
interface Row {
  id: string;
  createdAt: string;
  job: { id: string; title: string };
}
interface List {
  items: Row[];
  total: number;
  stages: Counts;
}
interface Detail extends Row {
  events: { author: string | null }[];
}
interface Stats {
  openJobs: number;
  thisWeek: number;
  stages: Counts;
}

const listQuery = z.object({
  site: z.enum(SITES).optional(),
  stage: z.enum(['NEW', 'SHORTLISTED', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED']).optional(),
  jobId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

const withSite = <T extends Row>(site: Site, row: T) => ({ ...row, job: { ...row.job, site } });
const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);

function addUp(all: Counts[]): Counts {
  const total: Counts = {};
  for (const counts of all) for (const [k, n] of Object.entries(counts)) total[k] = (total[k] ?? 0) + n;
  return total;
}

export function applicationRoutes(sites: SiteApis): Router {
  const router = Router();
  const find = (id: unknown) => sites.find<Detail>(`/applications/${idParam(id, 'Application')}`, 'Application');

  router.get('/', async (req, res) => {
    const { site, page, ...filters } = parse(listQuery, req.query);
    const skip = (page - 1) * PAGE_SIZE;
    // Across websites, any of them may own the whole page, so each gives everything up to its end; then they are merged.
    const range = site ? { skip, take: PAGE_SIZE } : { skip: 0, take: skip + PAGE_SIZE };
    if (range.take > MAX_TAKE) throw Errors.invalid('Choose one website to see older applications.');
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...filters, ...range })) if (v !== undefined && v !== '') query.set(k, String(v));

    const answers = await sites.ask<List>(site, `/applications?${query}`);
    let items = answers.flatMap((a) => a.data.items.map((row) => withSite(a.site, row)));
    if (!site) {
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      items = items.slice(skip, skip + PAGE_SIZE);
    }
    res.json({
      data: {
        items,
        total: sum(answers.map((a) => a.data.total)),
        page,
        pageSize: PAGE_SIZE,
        stages: addUp(answers.map((a) => a.data.stages)),
      },
    });
  });

  router.get('/:id', async (req, res) => {
    const { site, data } = await find(req.params.id);
    const events = data.events.map(({ author, ...e }) => ({ ...e, user: author ? { name: author } : null }));
    res.json({ data: { ...withSite(site, data), events } });
  });

  // The website's backend checks the input. The name in its history always comes from the session.
  for (const [action, status] of [['stage', 200], ['notes', 201]] as const) {
    router.post(`/:id/${action}`, async (req, res) => {
      const { site, data } = await find(req.params.id);
      await sites.call(site, `/applications/${data.id}/${action}`, 'POST', { ...req.body, author: req.user!.name });
      res.status(status).json({ data: null });
    });
  }

  router.get('/:id/resume', async (req, res) => {
    const { site, data } = await find(req.params.id);
    const file = await sites.fetch(site, `/applications/${data.id}/resume`);
    // Always a download: an applicant's file is never opened inside the admin panel's own origin.
    res
      .set('Content-Disposition', file.headers.get('content-disposition') ?? 'attachment')
      .set('Content-Type', file.headers.get('content-type') ?? 'application/octet-stream')
      .set('Cache-Control', 'private, no-store')
      .send(Buffer.from(await file.arrayBuffer()));
  });

  return router;
}

export function statsRoute(sites: SiteApis): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    const all = (await sites.ask<Stats>(undefined, '/stats')).map((a) => a.data);
    res.json({
      data: { openJobs: sum(all.map((s) => s.openJobs)), thisWeek: sum(all.map((s) => s.thisWeek)), stages: addUp(all.map((s) => s.stages)) },
    });
  });
  return router;
}
