import { uploadService } from '../../src/services/uploadService';
import { dynamoService } from '../../src/services/dynamoService';
import { s3Service } from '../../src/services/s3Service';
import { config } from '../../src/config/env';

describe('Idempotency Unit Tests', () => {
  beforeEach(() => {
    dynamoService.clearMemoryDb();
    s3Service.clearMemoryS3();
    config.useMockAws = true;
  });

  test('confirming the same chunk multiple times with exact ETag returns success without corrupting state', async () => {
    const ownerId = 'user_idempotent';
    const initRes = await uploadService.initiateUploadSession(
      ownerId,
      'idempotent_test.dat',
      10 * 1024 * 1024,
      'hash_idempotency_1',
      'application/octet-stream',
      5 * 1024 * 1024
    );

    const uploadId = initRes.uploadId!;
    const etag = '"md5_etag_part_1"';

    // First confirmation call
    const res1 = await uploadService.confirmChunkUpload(uploadId, 1, etag, ownerId);
    expect(res1.status).toBe('complete');
    expect(res1.idempotent).toBe(false);

    // Second duplicate confirmation call
    const res2 = await uploadService.confirmChunkUpload(uploadId, 1, etag, ownerId);
    expect(res2.status).toBe('complete');
    expect(res2.idempotent).toBe(true);

    // Third duplicate confirmation call
    const res3 = await uploadService.confirmChunkUpload(uploadId, 1, etag, ownerId);
    expect(res3.status).toBe('complete');
    expect(res3.idempotent).toBe(true);

    // Verify upload status remains 1/2 completed, progress 50%
    const status = await uploadService.getUploadStatus(uploadId, ownerId);
    expect(status.completedChunks).toBe(1);
    expect(status.completedChunkNumbers).toEqual([1]);
    expect(status.missingChunkNumbers).toEqual([2]);
  });
});
