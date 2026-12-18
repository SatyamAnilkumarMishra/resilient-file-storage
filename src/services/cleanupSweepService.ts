import { dynamoService } from './dynamoService';
import { s3Service } from './s3Service';
import { quotaService } from './quotaService';
import { logger } from '../utils/logger';

export const cleanupSweepService = {
  async sweepExpiredUploads(): Promise<number> {
    logger.info('Starting background cleanup sweep for expired upload sessions...');
    
    try {
      const expiredSessions = await dynamoService.findExpiredUploadSessions();
      if (expiredSessions.length === 0) {
        logger.info('Cleanup sweep complete: No expired upload sessions found.');
        return 0;
      }

      logger.info(`Found ${expiredSessions.length} expired upload sessions to clean up.`);

      let cleanedCount = 0;
      for (const session of expiredSessions) {
        try {
          const file = await dynamoService.getFile(session.fileId);
          if (file) {
            // Abort S3 Multipart Upload
            await s3Service.abortMultipartUpload(file.s3Key, session.uploadId);
            // Release reserved quota
            await quotaService.releaseQuota(session.ownerId, file.sizeBytes);
            // Mark file as deleted
            await dynamoService.updateFileStatus(file.fileId, 'deleted');
          }
          // Mark session as aborted
          await dynamoService.updateSessionStatus(session.uploadId, 'aborted');
          cleanedCount++;
          
          logger.info('Aborted expired upload session successfully', {
            uploadId: session.uploadId,
            fileId: session.fileId
          });
        } catch (err: any) {
          logger.error('Failed to clean up expired session', {
            uploadId: session.uploadId,
            error: err.message
          });
        }
      }

      logger.info(`Cleanup sweep complete: ${cleanedCount} orphaned sessions aborted and cleaned up.`);
      return cleanedCount;
    } catch (err: any) {
      logger.error('Error executing cleanup sweep', { error: err.message });
      return 0;
    }
  }
};
