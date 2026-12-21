import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from './errors.js';

// Only expected client conflicts are mapped. Internal constraint failures stay 500.
const conflicts: Record<string, { sqlstate: string; message: string }> = {
  owners_email_unique: { sqlstate: '23505', message: 'Owner email already exists' },
  work_orders_owner_fk: { sqlstate: '23503', message: 'Referenced owner does not exist' },
};

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) { next(error); return; }
  if (error instanceof ZodError) {
    const details = error.issues.flatMap((issue) => {
      if (issue.code === 'unrecognized_keys') {
        return issue.keys.map((key) => ({
          path: [...issue.path, key].join('.'),
          message: `Unexpected field; remove it from the request ${issue.path[0] === 'query' ? 'query' : 'body'}.`,
        }));
      }
      return [{ path: issue.path.join('.'), message: issue.message }];
    });
    res.status(400).json({ error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed; check the field errors in details.',
      details,
    } });
    return;
  }
  if (error instanceof AppError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  if (typeof error === 'object' && error !== null) {
    const fields = error as { type?: string; code?: string; constraint?: string };
    if (fields.type === 'entity.parse.failed' || fields.type === 'entity.too.large') {
      res.status(400).json({ error: { code: 'INVALID_BODY', message: fields.type === 'entity.too.large'
        ? 'Request body is too large; send at most 32 KB of JSON.'
        : 'Request body is not valid JSON; send a JSON object using double quotes for field names and strings, without trailing commas.' } });
      return;
    }
    const conflict = fields.constraint ? conflicts[fields.constraint] : undefined;
    if (conflict && fields.code === conflict.sqlstate) {
      res.status(409).json({ error: { code: 'CONFLICT', message: conflict.message } });
      return;
    }
  }
  console.error('Unhandled request error', { requestId: res.locals.requestId, error });
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
};
