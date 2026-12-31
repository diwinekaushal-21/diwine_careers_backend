import { Router } from 'express';
import { z } from 'zod';
import { Errors } from '../../utils/errors';
import { idParam, parse } from '../../utils/validate';
import { SITES, type Site, type SiteApis } from '../sites/sites';

interface Job {
  id: string;
  createdAt: string;
}

// Each website's backend checks the rest of the job itself; its field errors are passed on.
const jobInput = z.looseObject({ site: z.enum(SITES, 'Choose a website') });

export function adminJobRoutes(sites: SiteApis): Router {
  const router = Router();
  const find = (id: unknown) => sites.find<Job>(`/jobs/${idParam(id, 'Job')}`, 'Job');
  const withSite = (site: Site, job: Job) => ({ ...job, site });

  router.get('/', async (req, res) => {
    const q = parse(z.object({ site: z.enum(SITES).optional(), status: z.enum(['DRAFT', 'OPEN', 'CLOSED']).optional() }), req.query);
    const answers = await sites.ask<Job[]>(q.site, `/jobs${q.status ? `?status=${q.status}` : ''}`);
    const jobs = answers.flatMap(({ site, data }) => data.map((j) => withSite(site, j)));
    res.json({ data: jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
  });

  router.post('/', async (req, res) => {
    const { site, ...job } = parse(jobInput, req.body);
    res.status(201).json({ data: withSite(site, await sites.call<Job>(site, '/jobs', 'POST', job)) });
  });

  router.get('/:id', async (req, res) => {
    const { site, data } = await find(req.params.id);
    res.json({ data: withSite(site, data) });
  });

  router.put('/:id', async (req, res) => {
    const { site, ...job } = parse(jobInput, req.body);
    const found = await find(req.params.id);
    if (site !== found.site) throw Errors.validation({ site: 'The website cannot be changed. Create a new job instead.' });
    res.json({ data: withSite(site, await sites.call<Job>(site, `/jobs/${found.data.id}`, 'PUT', job)) });
  });

  router.delete('/:id', async (req, res) => {
    const { site, data } = await find(req.params.id);
    res.json({ data: await sites.call<null>(site, `/jobs/${data.id}`, 'DELETE') });
  });

  return router;
}
