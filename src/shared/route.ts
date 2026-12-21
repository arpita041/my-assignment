import type { RequestHandler, Response } from 'express';
import type { z } from 'zod';

// Route adapter validates input once before handing it to the HTTP controller.
export function route<S extends z.ZodType>(schema: S, controller: (input: z.output<S>, res: Response) => Promise<void>): RequestHandler {
  return async (req, res) => {
    const input = schema.parse({ params: req.params, query: req.query, body: req.body });
    await controller(input, res);
  };
}
