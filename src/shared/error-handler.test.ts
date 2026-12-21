import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { errorHandler } from './error-handler.js';
import { cursorError } from './validation.js';

function respond(error: unknown) {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  const next = vi.fn();
  errorHandler(error, {} as Request, { headersSent: false, locals: { requestId: 'test-request' }, status } as unknown as Response, next);
  return { status, json, next };
}
describe('validation error formatting', () => {
  it('identifies each unexpected field instead of the containing object', () => {
    const schema = z.object({ body: z.object({}).strict(), query: z.object({}).strict() });
    const result = schema.safeParse({ body: { extra: true, owner_id: null }, query: { sort: 'title' } });
    if (result.success) throw new Error('Expected validation failure');
    const { status, json } = respond(result.error);
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({ error: {
      code: 'VALIDATION_ERROR', message: 'Request validation failed; check the field errors in details.',
      details: [
        { path: 'body.extra', message: 'Unexpected field; remove it from the request body.' },
        { path: 'body.owner_id', message: 'Unexpected field; remove it from the request body.' },
        { path: 'query.sort', message: 'Unexpected field; remove it from the request query.' },
      ],
    } });
  });
  it('keeps cursor errors in the same validation envelope with their public path', () => {
    const { json } = respond(cursorError('Use nextCursor from the previous response.'));
    expect(json).toHaveBeenCalledWith({ error: {
      code: 'VALIDATION_ERROR', message: 'Request validation failed; check the field errors in details.',
      details: [{ path: 'query.cursor', message: 'Use nextCursor from the previous response.' }],
    } });
  });
  it.each([
    ['entity.parse.failed', 'Request body is not valid JSON; send a JSON object using double quotes for field names and strings, without trailing commas.'],
    ['entity.too.large', 'Request body is too large; send at most 32 KB of JSON.'],
  ])('formats %s without leaking parser metadata', (type, message) => {
    const { status, json } = respond({ type, body: 'secret request', stack: 'internal stack', message: 'private parser error' });
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({ error: { code: 'INVALID_BODY', message } });
  });
  it('does not expose database or stack details for unexpected errors', () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { status, json } = respond({ code: '23514', constraint: 'private_constraint', message: 'SELECT secret FROM owners', stack: 'private stack' });
      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
    } finally { logger.mockRestore(); }
  });
});
