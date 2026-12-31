import type { Env } from '../../config/env';
import { AppError, Errors } from '../../utils/errors';

/** The websites. Each has its own backend and database, which hold its jobs and applications. */
export const SITES = ['DIWINE_CODE', 'HOUSE_OF_REY'] as const;
export type Site = (typeof SITES)[number];

const NAMES: Record<Site, string> = { DIWINE_CODE: 'Diwine Code', HOUSE_OF_REY: 'House of Rey' };

interface ErrorBody {
  error?: { code?: string; message?: string; fields?: Record<string, string> };
}

/** Calls the backends of the websites with their secret keys. */
export class SiteApis {
  constructor(private readonly env: Env) {}

  /** The answer as it came. Throws the website's own error (4xx), or a 502 when that backend is down or broken. */
  async fetch(site: Site, path: string, method = 'GET', body?: unknown): Promise<Response> {
    const unavailable = (reason: unknown) => {
      console.error(`${site} backend: ${method} ${path}:`, reason);
      return new AppError(502, 'SITE_UNAVAILABLE', `The ${NAMES[site]} backend is not answering. Please try again.`);
    };
    let res: Response;
    try {
      res = await fetch(`${this.env[`${site}_API_URL`]}/api/internal${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.env[`${site}_API_KEY`]}`,
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw unavailable(err);
    }
    if (res.ok) return res;
    const { error } = ((await res.json().catch(() => null)) ?? {}) as ErrorBody;
    // A 401 means our key is wrong. It must not reach the browser, which would sign the person out.
    if (res.status >= 500 || res.status === 401 || !error?.message) throw unavailable(`HTTP ${res.status} ${error?.message ?? ''}`);
    throw new AppError(res.status, error.code ?? 'SITE_ERROR', error.message, error.fields);
  }

  async call<T>(site: Site, path: string, method = 'GET', body?: unknown): Promise<T> {
    const res = await this.fetch(site, path, method, body);
    return ((await res.json()) as { data: T }).data;
  }

  /** The same question to one website, or to all of them. */
  ask<T>(site: Site | undefined, path: string): Promise<{ site: Site; data: T }[]> {
    return Promise.all((site ? [site] : SITES).map(async (s) => ({ site: s, data: await this.call<T>(s, path) })));
  }

  /** Finds which website has this row. Ids are UUIDs, so at most one does. */
  async find<T>(path: string, what: string): Promise<{ site: Site; data: T }> {
    const answers = await Promise.allSettled(SITES.map((s) => this.call<T>(s, path)));
    let failure: unknown;
    for (const [i, a] of answers.entries()) {
      if (a.status === 'fulfilled') return { site: SITES[i]!, data: a.value };
      if (!(a.reason instanceof AppError && a.reason.statusCode === 404)) failure = a.reason;
    }
    // "Not found" is only certain when every website answered.
    throw failure ?? Errors.notFound(what);
  }
}
