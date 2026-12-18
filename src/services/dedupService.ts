import { dynamoService } from './dynamoService';
import { FileRecord } from '../models/types';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';

export interface DedupCheckResult {
  isDuplicate: boolean;
  file?: FileRecord;
}

export const dedupService = {
  async checkForDuplicate(ownerId: string, fileHash: string, fileName: string): Promise<DedupCheckResult> {
    const existingFile = await dynamoService.findCompletedFileByHash(ownerId, fileHash);

    if (existingFile) {
      logger.info('File deduplication hit', { ownerId, fileHash, existingFileId: existingFile.fileId });
      
      const newFileId = uuidv4();
      const now = new Date().toISOString();
      
      // Create a reference file record pointing to the exact same s3Key
      const dedupFile: FileRecord = {
        fileId: newFileId,
        ownerId,
        fileName: fileName || existingFile.fileName,
        s3Key: existingFile.s3Key,
        fileHash: existingFile.fileHash,
        sizeBytes: existingFile.sizeBytes,
        contentType: existingFile.contentType,
        status: 'complete',
        createdAt: now,
        updatedAt: now
      };

      await dynamoService.createFile(dedupFile);

      return {
        isDuplicate: true,
        file: dedupFile
      };
    }

    return { isDuplicate: false };
  }
};
