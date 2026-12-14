import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { dynamoService } from '../services/dynamoService';
import { s3Service, inMemoryS3 } from '../services/s3Service';
import { quotaService } from '../services/quotaService';
import { config } from '../config/env';

async function getOwnedFile(fileId: string, ownerId: string, res: Response) {
  const file = await dynamoService.getFile(fileId);
  if (!file || file.ownerId !== ownerId) {
    res.status(404).json({ error: 'NotFound', message: `File ${fileId} not found.` });
    return null;
  }
  return file;
}

export const fileController = {
  async listFiles(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const ownerId = req.user!.userId;
      const files = await dynamoService.listFilesByOwner(ownerId);
      res.status(200).json({ files });
    } catch (err) {
      next(err);
    }
  },

  async getFileDetails(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const ownerId = req.user!.userId;
      const { fileId } = req.params;

      const file = await getOwnedFile(fileId, ownerId, res);
      if (!file) return;

      const downloadUrl = await s3Service.generatePresignedDownloadUrl(file.s3Key);
      res.status(200).json({
        file,
        downloadUrl
      });
    } catch (err) {
      next(err);
    }
  },

  async deleteFile(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const ownerId = req.user!.userId;
      const { fileId } = req.params;

      const file = await getOwnedFile(fileId, ownerId, res);
      if (!file) return;

      await dynamoService.updateFileStatus(fileId, 'deleted');
      await quotaService.releaseQuota(ownerId, file.sizeBytes);

      res.status(200).json({ message: `File ${fileId} marked as deleted and storage quota released.` });
    } catch (err) {
      next(err);
    }
  },

  async getQuota(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const ownerId = req.user!.userId;
      const quota = await dynamoService.getUserQuota(ownerId);
      const used = quota ? quota.storageUsedBytes : 0;
      const max = quota ? quota.maxQuotaBytes : config.defaultUserQuotaBytes;
      const percent = Math.round((used / max) * 100);

      res.status(200).json({
        ownerId,
        storageUsedBytes: used,
        maxQuotaBytes: max,
        remainingBytes: Math.max(0, max - used),
        usedPercent: percent
      });
    } catch (err) {
      next(err);
    }
  },

  async downloadMockFile(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const key = req.query.key as string;
      const item = inMemoryS3.getObject(key);
      if (!item) {
        return res.status(404).send('Mock file not found');
      }
      res.setHeader('Content-Type', item.contentType);
      res.send(item.buffer);
    } catch (err) {
      next(err);
    }
  }
};
