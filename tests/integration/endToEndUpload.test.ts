import request from 'supertest';
import app from '../../src/app';
import { dynamoService } from '../../src/services/dynamoService';
import { s3Service } from '../../src/services/s3Service';
import { config } from '../../src/config/env';

describe('End-to-End Upload HTTP Integration Tests', () => {
  let token: string;
  let userId: string;

  beforeEach(async () => {
    dynamoService.clearMemoryDb();
    s3Service.clearMemoryS3();
    config.useMockAws = true;

    // Register test user
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'integration@storage.test', password: 'securePassword123' });

    expect(res.status).toBe(201);
    token = res.body.token;
    userId = res.body.user.userId;
  });

  test('Complete multipart upload flow over HTTP endpoints', async () => {
    const fileName = 'video_clip.mp4';
    const sizeBytes = 12 * 1024 * 1024; // 12MB
    const fileHash = 'sha256_video_checksum_999999';

    // 1. Initiate Upload Session
    const initRes = await request(app)
      .post('/api/uploads/init')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fileName,
        sizeBytes,
        fileHash,
        contentType: 'video/mp4',
        chunkSizeBytes: 5 * 1024 * 1024
      });

    expect(initRes.status).toBe(201);
    expect(initRes.body.uploadId).toBeDefined();
    expect(initRes.body.totalChunks).toBe(3);

    const uploadId = initRes.body.uploadId;

    // 2. Upload Chunk 1 directly to mock S3 endpoint
    const mockS3Res1 = await request(app)
      .put(`/api/uploads/mock-s3-upload?uploadId=${uploadId}&partNumber=1&key=test`)
      .send(Buffer.alloc(5 * 1024 * 1024, 'A'));
    expect(mockS3Res1.status).toBe(200);
    const etag1 = mockS3Res1.body.etag;

    // Confirm Chunk 1
    const confirmRes1 = await request(app)
      .post(`/api/uploads/${uploadId}/chunks/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ etag: etag1 });
    expect(confirmRes1.status).toBe(200);

    // 3. Upload Chunk 2
    const mockS3Res2 = await request(app)
      .put(`/api/uploads/mock-s3-upload?uploadId=${uploadId}&partNumber=2&key=test`)
      .send(Buffer.alloc(5 * 1024 * 1024, 'B'));
    const etag2 = mockS3Res2.body.etag;
    await request(app)
      .post(`/api/uploads/${uploadId}/chunks/2/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ etag: etag2 });

    // 4. Upload Chunk 3 (Last chunk: 2MB)
    const mockS3Res3 = await request(app)
      .put(`/api/uploads/mock-s3-upload?uploadId=${uploadId}&partNumber=3&key=test`)
      .send(Buffer.alloc(2 * 1024 * 1024, 'C'));
    const etag3 = mockS3Res3.body.etag;
    await request(app)
      .post(`/api/uploads/${uploadId}/chunks/3/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ etag: etag3 });

    // 5. Query Upload Status
    const statusRes = await request(app)
      .get(`/api/uploads/${uploadId}/status`)
      .set('Authorization', `Bearer ${token}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.completedChunks).toBe(3);
    expect(statusRes.body.missingChunkNumbers).toEqual([]);
    expect(statusRes.body.isComplete).toBe(true);

    // 6. Finalize Upload
    const finalizeRes = await request(app)
      .post(`/api/uploads/${uploadId}/finalize`)
      .set('Authorization', `Bearer ${token}`);
    expect(finalizeRes.status).toBe(200);
    expect(finalizeRes.body.status).toBe('complete');

    // 7. Verify List Files
    const listRes = await request(app)
      .get('/api/files')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.files.length).toBe(1);
    expect(listRes.body.files[0].fileName).toBe(fileName);
  });
});
