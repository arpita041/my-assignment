import { z } from 'zod';

export function trimmedText(field: string, max: number) {
  return z.string({
    error: (issue) => issue.input === undefined
      ? `${field} is required; provide a string between 1 and ${max} characters after trimming.`
      : `${field} must be a string between 1 and ${max} characters after trimming.`,
  }).trim()
    .min(1, `${field} must contain at least 1 non-whitespace character.`)
    .max(max, `${field} must be at most ${max} characters after trimming.`);
}

export function uuidField(field: string, nullable = false) {
  const expected = `a valid UUID${nullable ? ' or null' : ''}`;
  return z.uuid({
    error: (issue) => issue.input === undefined
      ? `${field} is required; provide ${expected}.`
      : `${field} must be ${expected}.`,
  }).transform((value) => value.toLowerCase());
}

// Cursor decoding is an input-validation concern; never expose parser internals.
export function cursorError(message: string): z.ZodError {
  return new z.ZodError([{ code: 'custom', path: ['query', 'cursor'], message }]);
}
