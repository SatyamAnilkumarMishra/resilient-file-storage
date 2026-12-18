import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
export declare const uploadController: {
    initiate(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void>;
    getPartUrl(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void>;
    confirmChunk(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void>;
    getStatus(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void>;
    finalize(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void>;
    mockS3Upload(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void>;
};
