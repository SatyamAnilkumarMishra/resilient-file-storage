import { uploadService } from '../../src/services/uploadService';
import { dynamoService } from '../../src/services/dynamoService';
import { s3Service } from '../../src/services/s3Service';
import { quotaService } from '../../src/services/quotaService';
import { config } from '../../src/config/env';

describe('Quota Service Unit Tests', () => {
  beforeEach(() => {
    dynamoService.clearMemoryDb();
    s3Service.clearMemoryS3();
    config.useMockAws = true;
  });

  test('should reject upload initiation when user storage quota is exceeded', async () => {
    const ownerId = 'user_quota_test';
    // Set max quota to 20MB
    await dynamoService.addUsedQuota(ownerId, 0);
    const quota = await dynamoService.getUserQuota(ownerId);
    quota.maxQuotaBytes = 20 * 1024 * 1024; // 20MB
    dynamoService.putQuota(quota);

    // Upload 15MB file (valid)
    await uploadService.initiateUploadSession(
      ownerId,
      'file1.bin',
      15 * 1024 * 1024,
      'hash_q1',
      'application/octet-stream',
      5 * 1024 * 1024
    );

    // Attempt second 10MB upload (15 + 10 = 25MB > 20MB max quota)
    await expect(
      uploadService.initiateUploadSession(
        ownerId,
        'file2.bin',
        10 * 1024 * 1024,
        'hash_q2',
        'application/octet-stream',
        5 * 1024 * 1024
      )
    ).rejects.toThrow('Storage quota exceeded');
  });

  test('releasing quota decreases used storage balance', async () => {
    const ownerId = 'user_release_quota';
    await dynamoService.addUsedQuota(ownerId, 1000);
    
    let quota = await dynamoService.getUserQuota(ownerId);
    expect(quota.storageUsedBytes).toBe(1000);

    await quotaService.releaseQuota(ownerId, 1000);

    quota = await dynamoService.getUserQuota(ownerId);
    expect(quota.storageUsedBytes).toBe(0);
  });
});
