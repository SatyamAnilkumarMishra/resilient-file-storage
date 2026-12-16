import { uploadService } from '../../src/services/uploadService';
import { dynamoService } from '../../src/services/dynamoService';
import { s3Service } from '../../src/services/s3Service';
import { config } from '../../src/config/env';

describe('Deduplication Unit Tests', () => {
  beforeEach(() => {
    dynamoService.clearMemoryDb();
    s3Service.clearMemoryS3();
    config.useMockAws = true;
  });

  test('uploading a file with duplicate hash skips upload session and returns complete file reference', async () => {
    const ownerId = 'user_dedup';
    const fileHash = 'sha256_identical_file_checksum';

    // 1. Upload first file completely
    const init1 = await uploadService.initiateUploadSession(
      ownerId,
      'original_file.zip',
      10 * 1024 * 1024,
      fileHash,
      'application/zip',
      5 * 1024 * 1024
    );

    await uploadService.confirmChunkUpload(init1.uploadId!, 1, '"etag1"', ownerId);
    await uploadService.confirmChunkUpload(init1.uploadId!, 2, '"etag2"', ownerId);
    await uploadService.finalizeUpload(init1.uploadId!, ownerId);

    // 2. Upload second file with exact same hash
    const init2 = await uploadService.initiateUploadSession(
      ownerId,
      'duplicate_file.zip',
      10 * 1024 * 1024,
      fileHash,
      'application/zip',
      5 * 1024 * 1024
    );

    expect(init2.deduplicated).toBe(true);
    expect(init2.file).toBeDefined();
    expect(init2.file?.status).toBe('complete');
    expect(init2.file?.fileHash).toBe(fileHash);
    expect(init2.file?.fileName).toBe('duplicate_file.zip');
    expect(init2.uploadId).toBeUndefined(); // Session was skipped entirely!
  });
});
