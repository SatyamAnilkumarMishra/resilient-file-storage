import { dynamoService } from './dynamoService';
import { s3Service } from './s3Service';
import { dedupService } from './dedupService';
import { quotaService } from './quotaService';
import { config } from '../config/env';
import {
  FileRecord,
  UploadSessionRecord,
  UploadChunkRecord,
  UploadStatusResponse,
  FinalizeUploadResponse
} from '../models/types';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';

async function getAuthorizedSession(uploadId: string, ownerId: string): Promise<UploadSessionRecord> {
  const session = await dynamoService.getUploadSession(uploadId);
  if (!session) {
    throw new Error(`Upload session ${uploadId} not found`);
  }
  if (session.ownerId !== ownerId) {
    throw new Error('Unauthorized access to upload session');
  }
  return session;
}

export const uploadService = {
  async initiateUploadSession(
    ownerId: string,
    fileName: string,
    sizeBytes: number,
    fileHash: string,
    contentType: string = 'application/octet-stream',
    customChunkSize?: number
  ) {
    if (!fileName || !sizeBytes || sizeBytes <= 0 || !fileHash) {
      throw new Error('Invalid upload session parameters: fileName, sizeBytes (>0), and fileHash are required.');
    }

    // 1. Check Deduplication
    const dedupResult = await dedupService.checkForDuplicate(ownerId, fileHash, fileName);
    if (dedupResult.isDuplicate && dedupResult.file) {
      return {
        deduplicated: true,
        file: dedupResult.file,
        message: 'File deduplicated successfully. No chunk upload required.'
      };
    }

    // 2. Atomic Quota Reservation
    await quotaService.checkAndReserveQuota(ownerId, sizeBytes);

    // 3. Determine Chunk Size & Chunks Count
    const minChunkSize = 5 * 1024 * 1024; // 5MB S3 standard minimum
    const chunkSize = customChunkSize && customChunkSize >= 1024 * 1024
      ? customChunkSize
      : (sizeBytes < minChunkSize ? sizeBytes : Math.max(minChunkSize, config.defaultChunkSizeBytes));

    const totalChunks = Math.ceil(sizeBytes / chunkSize);
    const fileId = uuidv4();
    const s3Key = `uploads/${ownerId}/${fileId}/${fileName}`;

    // 4. Create S3 Multipart Upload Session
    const uploadId = await s3Service.createMultipartUpload(s3Key, contentType);

    const now = new Date().toISOString();
    const expiresAt = Math.floor(Date.now() / 1000) + config.uploadExpirationHours * 3600;

    // 5. Create File Record in DynamoDB
    const fileRecord: FileRecord = {
      fileId,
      ownerId,
      fileName,
      s3Key,
      fileHash,
      sizeBytes,
      contentType,
      status: 'uploading',
      createdAt: now,
      updatedAt: now
    };
    await dynamoService.createFile(fileRecord);

    // 6. Create Upload Session Record in DynamoDB
    const sessionRecord: UploadSessionRecord = {
      uploadId,
      fileId,
      ownerId,
      totalChunks,
      chunkSizeBytes: chunkSize,
      status: 'in_progress',
      createdAt: now,
      expiresAt
    };
    await dynamoService.createUploadSession(sessionRecord);

    // 7. Initialize Chunk Status Records in DynamoDB
    const chunkPromises: Promise<void>[] = [];
    const presignedUrlPromises: Promise<{ chunkNumber: number; url: string }>[] = [];

    for (let chunkNumber = 1; chunkNumber <= totalChunks; chunkNumber++) {
      const isLastChunk = chunkNumber === totalChunks;
      const expectedSize = isLastChunk
        ? sizeBytes - (totalChunks - 1) * chunkSize
        : chunkSize;

      const chunkRecord: UploadChunkRecord = {
        uploadId,
        chunkNumber,
        status: 'pending',
        sizeBytes: expectedSize,
        completedAt: null
      };

      chunkPromises.push(dynamoService.saveChunkRecord(chunkRecord));
      presignedUrlPromises.push(
        s3Service.generatePresignedPartUrl(s3Key, uploadId, chunkNumber).then(url => ({
          chunkNumber,
          url
        }))
      );
    }

    await Promise.all(chunkPromises);
    const chunkUrls = await Promise.all(presignedUrlPromises);

    logger.info('Upload session initiated successfully', {
      uploadId,
      fileId,
      ownerId,
      totalChunks,
      sizeBytes
    });

    return {
      deduplicated: false,
      uploadId,
      fileId,
      totalChunks,
      chunkSizeBytes: chunkSize,
      expiresAt,
      chunkUrls
    };
  },

  async getPresignedPartUrl(uploadId: string, chunkNumber: number, ownerId: string): Promise<string> {
    const session = await getAuthorizedSession(uploadId, ownerId);
    if (chunkNumber < 1 || chunkNumber > session.totalChunks) {
      throw new Error(`Invalid chunk number ${chunkNumber}. Session has ${session.totalChunks} total chunks.`);
    }

    const file = await dynamoService.getFile(session.fileId);
    if (!file) {
      throw new Error(`Associated file ${session.fileId} not found`);
    }

    return await s3Service.generatePresignedPartUrl(file.s3Key, uploadId, chunkNumber);
  },

  async confirmChunkUpload(
    uploadId: string,
    chunkNumber: number,
    etag: string,
    ownerId: string
  ) {
    if (!etag) {
      throw new Error('ETag parameter is required to confirm chunk completion');
    }

    const session = await getAuthorizedSession(uploadId, ownerId);

    const chunks = await dynamoService.getChunksForUpload(uploadId);
    const existingChunk = chunks.find(c => c.chunkNumber === chunkNumber);

    // Idempotency check: If chunk is already completed with exact same ETag, return success!
    if (existingChunk && existingChunk.status === 'complete' && existingChunk.etag === etag) {
      logger.info('Idempotent chunk confirmation received (already complete)', {
        uploadId,
        chunkNumber,
        etag
      });
      return {
        uploadId,
        chunkNumber,
        status: 'complete',
        etag,
        idempotent: true
      };
    }

    // Confirm chunk completion in DynamoDB
    await dynamoService.confirmChunk(uploadId, chunkNumber, etag);

    logger.info('Chunk confirmed successfully', {
      uploadId,
      chunkNumber,
      etag
    });

    return {
      uploadId,
      chunkNumber,
      status: 'complete',
      etag,
      idempotent: false
    };
  },

  async getUploadStatus(uploadId: string, ownerId: string): Promise<UploadStatusResponse> {
    const session = await getAuthorizedSession(uploadId, ownerId);

    const chunks = await dynamoService.getChunksForUpload(uploadId);

    const completedChunkNumbers: number[] = [];
    const missingChunkNumbers: number[] = [];

    for (let i = 1; i <= session.totalChunks; i++) {
      const chunk = chunks.find(c => c.chunkNumber === i);
      if (chunk && chunk.status === 'complete') {
        completedChunkNumbers.push(i);
      } else {
        missingChunkNumbers.push(i);
      }
    }

    const completedChunks = completedChunkNumbers.length;
    const progressPercent = Math.round((completedChunks / session.totalChunks) * 100);

    return {
      uploadId,
      fileId: session.fileId,
      status: session.status,
      totalChunks: session.totalChunks,
      completedChunks,
      completedChunkNumbers,
      missingChunkNumbers,
      progressPercent,
      isComplete: missingChunkNumbers.length === 0
    };
  },

  async finalizeUpload(uploadId: string, ownerId: string): Promise<FinalizeUploadResponse> {
    const session = await getAuthorizedSession(uploadId, ownerId);

    const file = await dynamoService.getFile(session.fileId);
    if (!file) {
      throw new Error(`File ${session.fileId} not found`);
    }

    // Idempotency: If session is already complete, return success
    if (session.status === 'complete' && file.status === 'complete') {
      return {
        fileId: file.fileId,
        s3Key: file.s3Key,
        status: file.status,
        fileName: file.fileName,
        sizeBytes: file.sizeBytes,
        message: 'Upload session already finalized (idempotent).'
      };
    }

    // Check chunk completion status in DynamoDB
    const chunks = await dynamoService.getChunksForUpload(uploadId);
    const incompleteChunks = chunks.filter(c => c.status !== 'complete');

    if (incompleteChunks.length > 0 || chunks.length < session.totalChunks) {
      const missingChunkNums = [];
      for (let i = 1; i <= session.totalChunks; i++) {
        const found = chunks.find(c => c.chunkNumber === i && c.status === 'complete');
        if (!found) missingChunkNums.push(i);
      }
      throw new Error(`Cannot finalize upload ${uploadId}. Missing or incomplete chunks: [${missingChunkNums.join(', ')}]`);
    }

    // Sort chunk parts by chunk number (PartNumber)
    const sortedParts = chunks
      .sort((a, b) => a.chunkNumber - b.chunkNumber)
      .map(c => ({
        PartNumber: c.chunkNumber,
        ETag: c.etag!
      }));

    // Update session status to finalizing
    await dynamoService.updateSessionStatus(uploadId, 'finalizing');

    // Call S3 CompleteMultipartUpload
    await s3Service.completeMultipartUpload(file.s3Key, uploadId, sortedParts);

    // Update statuses to complete
    await dynamoService.updateSessionStatus(uploadId, 'complete');
    await dynamoService.updateFileStatus(file.fileId, 'complete');

    // Confirm Quota
    await quotaService.confirmQuota(ownerId, file.sizeBytes);

    logger.info('Upload finalized successfully', { uploadId, fileId: file.fileId, s3Key: file.s3Key });

    return {
      fileId: file.fileId,
      s3Key: file.s3Key,
      status: 'complete',
      fileName: file.fileName,
      sizeBytes: file.sizeBytes,
      message: 'Multipart upload finalized successfully.'
    };
  }
};
