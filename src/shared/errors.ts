export class AppError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}
export const notFound = (entity: string): AppError => new AppError(404, 'NOT_FOUND', `${entity} not found`);
