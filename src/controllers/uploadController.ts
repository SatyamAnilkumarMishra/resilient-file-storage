import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { uploadService } from '../services/uploadService';
import { inMemoryS3 } from '../services/s3Service';
import { logger } from '../utils/logger';

export const uploadController = {
  async initiate(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const ownerId = req.user!.userId;
      const { fileName, sizeBytes, fileHash, contentType, chunkSizeBytes } = req.body;

      const result = await uploadService.initiateUploadSession(
        ownerId,
        fileName,
        sizeBytes,
        fileHash,
        contentType,
        chunkSizeBytes
      );

      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },

  async getPartUrl(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const ownerId = req.user!.userId;
      const { uploadId, chunkNumber } = req.params;
      const partNum = parseInt(chunkNumber, 10);

      const url = await uploadService.getPresignedPartUrl(uploadId, partNum, ownerId);
      res.status(200).json({ uploadId, chunkNumber: partNum, presignedUrl: url });
    } catch (err) {
      next(err);
    }
  },

  async confirmChunk(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const ownerId = req.user!.userId;
      const { uploadId, chunkNumber } = req.params;
      const { etag } = req.body;
      const partNum = parseInt(chunkNumber, 10);

      const result = await uploadService.confirmChunkUpload(uploadId, partNum, etag, ownerId);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  async getStatus(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const ownerId = req.user!.userId;
      const { uploadId } = req.params;

      const status = await uploadService.getUploadStatus(uploadId, ownerId);
      res.status(200).json(status);
    } catch (err) {
      next(err);
    }
  },

  async finalize(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const ownerId = req.user!.userId;
      const { uploadId } = req.params;

      const result = await uploadService.finalizeUpload(uploadId, ownerId);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  // Mock S3 Endpoint for direct binary part uploads during local testing
  async mockS3Upload(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const uploadId = req.query.uploadId as string;
      const partNumber = parseInt(req.query.partNumber as string, 10);
      
      const chunks: Buffer[] = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        const buffer = Buffer.concat(chunks);
        const etag = inMemoryS3.savePart(uploadId, partNumber, buffer);
        logger.info('Mock S3 received chunk upload', { uploadId, partNumber, size: buffer.length, etag });
        
        res.setHeader('ETag', etag);
        res.status(200).json({ etag, message: 'Chunk saved to mock S3' });
      });
    } catch (err) {
      next(err);
    }
  }
};
