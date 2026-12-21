import { z } from 'zod';
import { pageQuery, uuid } from '../../shared/pagination.js';
import { trimmedText } from '../../shared/validation.js';

export const ownerCreateSchema = z.object({ body: z.object({
  name: trimmedText('name', 120),
  email: z.string({
    error: (issue) => issue.input === undefined
      ? 'email is required; provide an email address such as alex@example.com.'
      : 'email must be a string containing an email address such as alex@example.com.',
  }).trim().toLowerCase().pipe(z.email({
    error: 'email must be a valid email address, such as alex@example.com.',
  }).max(254, 'email must be at most 254 characters after trimming.')),
}, { error: 'Request body must be a JSON object with name and email.' }).strict() });
export const ownerListSchema = z.object({ query: z.object(pageQuery).strict() });
export const ownerDetailSchema = z.object({ params: z.object({ id: uuid }) });
