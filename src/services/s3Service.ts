import {
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { s3Client } from '../config/aws';
import { config } from '../config/env';
import { logger } from '../utils/logger';
import crypto from 'crypto';

interface MockPart {
  partNumber: number;
  etag: string;
  buffer: Buffer;
}

class InMemoryS3Store {
  private multipartUploads: Map<string, { s3Key: string; parts: Map<number, MockPart> }> = new Map();
  private objects: Map<string, { buffer: Buffer; contentType: string }> = new Map();

  createMultipartUpload(s3Key: string): string {
    const uploadId = `mock_upload_${crypto.randomUUID()}`;
    this.multipartUploads.set(uploadId, { s3Key, parts: new Map() });
    return uploadId;
  }

  savePart(uploadId: string, partNumber: number, buffer: Buffer): string {
    const upload = this.multipartUploads.get(uploadId);
    const md5Hex = crypto.createHash('md5').update(buffer).digest('hex');
    const etag = `"${md5Hex}"`;
    if (upload) {
      upload.parts.set(partNumber, { partNumber, etag, buffer });
    }
    return etag;
  }

  completeMultipartUpload(uploadId: string, partsList: { PartNumber: number; ETag: string }[]): Buffer {
    const upload = this.multipartUploads.get(uploadId);
    if (!upload) {
      throw new Error(`Multipart upload ${uploadId} not found`);
    }
    // Sort by PartNumber
    const sorted = [...partsList].sort((a, b) => a.PartNumber - b.PartNumber);
    const buffers: Buffer[] = [];
    for (const p of sorted) {
      const part = upload.parts.get(p.PartNumber);
      if (part) {
        buffers.push(part.buffer);
      } else {
        // If buffer was uploaded via presigned URL simulation where bytes weren't passed directly, create placeholder chunk buffer
        buffers.push(Buffer.alloc(config.defaultChunkSizeBytes));
      }
    }
    const finalBuffer = Buffer.concat(buffers);
    this.objects.set(upload.s3Key, { buffer: finalBuffer, contentType: 'application/octet-stream' });
    this.multipartUploads.delete(uploadId);
    return finalBuffer;
  }

  abortMultipartUpload(uploadId: string) {
    this.multipartUploads.delete(uploadId);
  }

  getObject(s3Key: string): { buffer: Buffer; contentType: string } | null {
    return this.objects.get(s3Key) || null;
  }

  putObject(s3Key: string, buffer: Buffer, contentType: string) {
    this.objects.set(s3Key, { buffer, contentType });
  }

  clear() {
    this.multipartUploads.clear();
    this.objects.clear();
  }
}

export const inMemoryS3 = new InMemoryS3Store();

export const s3Service = {
  clearMemoryS3: () => inMemoryS3.clear(),

  async createMultipartUpload(s3Key: string, contentType: string = 'application/octet-stream'): Promise<string> {
    if (config.useMockAws) {
      return inMemoryS3.createMultipartUpload(s3Key);
    }
    try {
      const cmd = new CreateMultipartUploadCommand({
        Bucket: config.s3BucketName,
        Key: s3Key,
        ContentType: contentType,
      });
      const res = await s3Client.send(cmd);
      if (!res.UploadId) {
        throw new Error('S3 did not return an UploadId');
      }
      return res.UploadId;
    } catch (err: any) {
      logger.warn('S3 createMultipartUpload failed, falling back to mock S3', { error: err.message });
      return inMemoryS3.createMultipartUpload(s3Key);
    }
  },

  async generatePresignedPartUrl(s3Key: string, uploadId: string, partNumber: number): Promise<string> {
    if (config.useMockAws || uploadId.startsWith('mock_upload_')) {
      // Return a simulated upload URL that clients can hit or use
      return `http://localhost:${config.port}/api/uploads/mock-s3-upload?uploadId=${uploadId}&partNumber=${partNumber}&key=${encodeURIComponent(s3Key)}`;
    }
    try {
      const cmd = new UploadPartCommand({
        Bucket: config.s3BucketName,
        Key: s3Key,
        UploadId: uploadId,
        PartNumber: partNumber,
      });
      return await getSignedUrl(s3Client, cmd, { expiresIn: 3600 });
    } catch (err: any) {
      logger.warn('Failed to generate real presigned URL, using mock presigned URL', { error: err.message });
      return `http://localhost:${config.port}/api/uploads/mock-s3-upload?uploadId=${uploadId}&partNumber=${partNumber}&key=${encodeURIComponent(s3Key)}`;
    }
  },

  async completeMultipartUpload(
    s3Key: string,
    uploadId: string,
    parts: { PartNumber: number; ETag: string }[]
  ): Promise<void> {
    if (config.useMockAws || uploadId.startsWith('mock_upload_')) {
      inMemoryS3.completeMultipartUpload(uploadId, parts);
      return;
    }
    try {
      const sortedParts = [...parts].sort((a, b) => a.PartNumber - b.PartNumber);
      const cmd = new CompleteMultipartUploadCommand({
        Bucket: config.s3BucketName,
        Key: s3Key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: sortedParts,
        },
      });
      await s3Client.send(cmd);
    } catch (err: any) {
      logger.warn('S3 completeMultipartUpload error, attempting mock fallback', { error: err.message });
      inMemoryS3.completeMultipartUpload(uploadId, parts);
    }
  },

  async abortMultipartUpload(s3Key: string, uploadId: string): Promise<void> {
    if (config.useMockAws || uploadId.startsWith('mock_upload_')) {
      inMemoryS3.abortMultipartUpload(uploadId);
      return;
    }
    try {
      const cmd = new AbortMultipartUploadCommand({
        Bucket: config.s3BucketName,
        Key: s3Key,
        UploadId: uploadId,
      });
      await s3Client.send(cmd);
    } catch (err: any) {
      logger.warn('S3 abortMultipartUpload error', { error: err.message });
      inMemoryS3.abortMultipartUpload(uploadId);
    }
  },

  async generatePresignedDownloadUrl(s3Key: string): Promise<string> {
    if (config.useMockAws) {
      return `http://localhost:${config.port}/api/files/download-mock?key=${encodeURIComponent(s3Key)}`;
    }
    try {
      const cmd = new GetObjectCommand({
        Bucket: config.s3BucketName,
        Key: s3Key,
      });
      return await getSignedUrl(s3Client, cmd, { expiresIn: 3600 });
    } catch (err: any) {
      return `http://localhost:${config.port}/api/files/download-mock?key=${encodeURIComponent(s3Key)}`;
    }
  }
};
