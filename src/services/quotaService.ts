import { dynamoService } from './dynamoService';
import { config } from '../config/env';
import { logger } from '../utils/logger';

export const quotaService = {
  async checkAndReserveQuota(ownerId: string, fileSize: number): Promise<void> {
    const quota = await dynamoService.getUserQuota(ownerId);
    const currentUsed = quota ? quota.storageUsedBytes : 0;
    const maxQuota = quota ? quota.maxQuotaBytes : config.defaultUserQuotaBytes;

    if (currentUsed + fileSize > maxQuota) {
      logger.warn('Storage quota limit exceeded', { ownerId, currentUsed, fileSize, maxQuota });
      throw new Error(`Storage quota exceeded. Used: ${currentUsed} bytes, Attempting to upload: ${fileSize} bytes, Max Quota: ${maxQuota} bytes.`);
    }

    // Atomically increment quota
    await dynamoService.addUsedQuota(ownerId, fileSize);
    logger.info('Quota reserved successfully', { ownerId, deltaBytes: fileSize });
  },

  async confirmQuota(ownerId: string, fileSize: number): Promise<void> {
    // Quota was already reserved during init session, no net change needed
    logger.info('Quota confirmed for completed upload', { ownerId, fileSize });
  },

  async releaseQuota(ownerId: string, fileSize: number): Promise<void> {
    // Release quota when upload is aborted or expired
    await dynamoService.addUsedQuota(ownerId, -Math.abs(fileSize));
    logger.info('Quota released for aborted/expired upload', { ownerId, releasedBytes: fileSize });
  }
};
