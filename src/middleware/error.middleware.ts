import type { ErrorRequestHandler } from 'express';
import { MulterError } from 'multer';
import { AppError, Errors } from '../utils/errors';

function toAppError(err: unknown): AppError | null {
  if (err instanceof AppError) return err;
  if (err instanceof MulterError) {
    return err.code === 'LIMIT_FILE_SIZE'
      ? Errors.validation({ resume: 'The file is larger than 5 MB' })
      : Errors.invalid('The form could not be read.');
  }
  // Two requests raced past the same check; the database's unique index stopped the second.
  if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2002') return Errors.conflict('This already exists.');
  // Errors raised by Express's own body parser (bad JSON, too large).
  if (typeof err === 'object' && err !== null && 'expose' in err && err.expose === true && 'status' in err) {
    return new AppError(Number(err.status), 'BAD_REQUEST', 'The request could not be read.');
  }
  return null;
}

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const known = toAppError(err);
  if (!known) console.error(`${req.method} ${req.path}`, err);
  const e = known ?? new AppError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
  res.status(e.statusCode).json({ error: { code: e.code, message: e.message, fields: e.fields } });
};
