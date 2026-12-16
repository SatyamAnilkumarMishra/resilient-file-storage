import { uploadService } from '../../src/services/uploadService';
import { dynamoService } from '../../src/services/dynamoService';
import { s3Service } from '../../src/services/s3Service';
import { config } from '../../src/config/env';

describe('UploadService Unit Tests', () => {
  beforeEach(() => {
    dynamoService.clearMemoryDb();
    s3Service.clearMemoryS3();
    config.useMockAws = true;
  });

  test('should initiate upload session correctly with chunk calculation', async () => {
    const ownerId = 'user_123';
    const fileName = 'test_large_document.pdf';
    const sizeBytes = 15 * 1024 * 1024; // 15MB file
    const fileHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

    const result = await uploadService.initiateUploadSession(
      ownerId,
      fileName,
      sizeBytes,
      fileHash,
      'application/pdf',
      5 * 1024 * 1024 // 5MB chunks
    );

    expect(result.deduplicated).toBe(false);
    expect(result.uploadId).toBeDefined();
    expect(result.fileId).toBeDefined();
    expect(result.totalChunks).toBe(3);
    expect(result.chunkUrls?.length).toBe(3);

    const status = await uploadService.getUploadStatus(result.uploadId!, ownerId);
    expect(status.totalChunks).toBe(3);
    expect(status.completedChunks).toBe(0);
    expect(status.missingChunkNumbers).toEqual([1, 2, 3]);
  });

  test('should reject initiation with invalid parameters', async () => {
    await expect(
      uploadService.initiateUploadSession('user_123', '', 0, '')
    ).rejects.toThrow('Invalid upload session parameters');
  });

  test('should allow chunk confirmation and status update', async () => {
    const ownerId = 'user_123';
    const result = await uploadService.initiateUploadSession(
      ownerId,
      'sample.bin',
      10 * 1024 * 1024,
      'hash_12345',
      'application/octet-stream',
      5 * 1024 * 1024
    );

    const confirmRes = await uploadService.confirmChunkUpload(result.uploadId!, 1, '"etag_chunk_1"', ownerId);
    expect(confirmRes.status).toBe('complete');
    expect(confirmRes.etag).toBe('"etag_chunk_1"');

    const status = await uploadService.getUploadStatus(result.uploadId!, ownerId);
    expect(status.completedChunks).toBe(1);
    expect(status.completedChunkNumbers).toEqual([1]);
    expect(status.missingChunkNumbers).toEqual([2]);
    expect(status.progressPercent).toBe(50);
  });
});
