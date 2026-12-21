import { z } from 'zod';
import { pageQuery, uuid } from '../../shared/pagination.js';
import { trimmedText, uuidField } from '../../shared/validation.js';

export const statusSchema = z.enum(['open', 'in_progress', 'completed', 'cancelled'], {
  error: (issue) => issue.input === undefined
    ? 'status is required; provide one of: open, in_progress, completed, cancelled.'
    : 'status must be one of: open, in_progress, completed, cancelled.',
});
export const prioritySchema = z.enum(['low', 'medium', 'high'], {
  error: (issue) => issue.input === undefined
    ? 'priority is required; provide one of: low, medium, high. There is no default.'
    : 'priority must be one of: low, medium, high.',
});
const params = z.object({ id: uuid });
const ownerId = uuidField('ownerId', true).nullable();
export const workOrderCreateSchema = z.object({ body: z.object({
  title: trimmedText('title', 200),
  description: trimmedText('description', 5000),
  priority: prioritySchema,
  ownerId: ownerId.optional(),
}, { error: 'Request body must be a JSON object with title, description, and priority; ownerId is optional.' }).strict() });
export const workOrderListSchema = z.object({ query: z.object({
  ...pageQuery,
  status: statusSchema.optional(),
  priority: prioritySchema.optional(),
  ownerId: z.union([uuid, z.literal('unassigned')], {
    error: "ownerId filter must be a valid UUID or 'unassigned'; omit it to include all owners.",
  }).optional(),
}).strict() });
export const workOrderDetailSchema = z.object({ params });
export const workOrderStatusSchema = z.object({ params, body: z.object({ status: statusSchema }, {
  error: 'Request body must be a JSON object with status: open, in_progress, completed, or cancelled.',
}).strict() });
export const workOrderOwnerSchema = z.object({ params, body: z.object({ ownerId }, {
  error: 'Request body must be a JSON object with ownerId: a UUID to assign, or null to unassign.',
}).strict() });
export const workOrderHistorySchema = z.object({ params, query: z.object(pageQuery).strict() });
