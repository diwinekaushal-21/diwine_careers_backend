/** An error whose message is safe to show to the client. */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    /** Field name → message, for forms. */
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const Errors = {
  validation: (fields: Record<string, string>) => new AppError(400, 'VALIDATION_ERROR', 'Please check the highlighted fields.', fields),
  invalid: (message: string) => new AppError(400, 'VALIDATION_ERROR', message),
  invalidCredentials: () => new AppError(401, 'INVALID_CREDENTIALS', 'Wrong email or password.'),
  authRequired: () => new AppError(401, 'AUTH_REQUIRED', 'Please sign in.'),
  notFound: (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found.`),
  conflict: (message: string) => new AppError(409, 'CONFLICT', message),
  tooMany: () => new AppError(429, 'TOO_MANY_REQUESTS', 'Too many attempts. Please wait a while and try again.'),
};
