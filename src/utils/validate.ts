import { z } from 'zod';
import { Errors } from './errors';

/** Parses input, or throws a 400 naming the first problem of each field. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join('.') || 'form'] ??= issue.message;
  throw Errors.validation(fields);
}

export const requiredText = (max: number) => z.string('Required').trim().min(1, 'Required').max(max, `At most ${max} characters`);

/** An optional text; blank is stored as null. */
export const optionalText = (max: number) =>
  z.string().trim().max(max, `At most ${max} characters`).nullish().transform((v) => v || null);

export const emailText = z.string('Required').trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address'));

/** A row id from the URL. A malformed one is simply not found. */
export function idParam(value: unknown, what: string): string {
  const id = z.uuid().safeParse(value);
  if (!id.success) throw Errors.notFound(what);
  return id.data;
}
