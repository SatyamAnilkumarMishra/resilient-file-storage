import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger';

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  logger.error('Unhandled API Error', {
    path: req.path,
    method: req.method,
    message: err.message,
    stack: err.stack
  });

  const statusCode = err.statusCode || (err.message && err.message.includes('not found') ? 404 : 400);

  res.status(statusCode).json({
    error: err.name || 'ApplicationError',
    message: err.message || 'An unexpected error occurred.',
    path: req.path
  });
}
