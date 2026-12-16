import request from 'supertest';
import app from '../../src/app';
import { dynamoService } from '../../src/services/dynamoService';
import { s3Service } from '../../src/services/s3Service';
import { config } from '../../src/config/env';
import crypto from 'crypto';

describe('Resumable Network Disconnect & Chaos Integration Test', () => {
  let token: string;

  beforeEach(async () => {
    dynamoService.clearMemoryDb();
    s3Service.clearMemoryS3();
    config.useMockAws = true;

    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'chaos@storage.test', password: 'chaosPassword123' });
    token = res.body.token;
  });

  test('Simulate abrupt network drop mid-upload, resume missing chunks out-of-order, and finalize file cleanly', async () => {
    const fileName = 'large_archive_25MB.iso';
    const chunkSize = 5 * 1024 * 1024;
    const totalChunks = 5; // 25MB = 5 x 5MB chunks
    const sizeBytes = chunkSize * totalChunks;
    const fileHash = 'sha256_chaos_file_checksum_abc123';

    // 1. Client initiates upload session
    const initRes = await request(app)
      .post('/api/uploads/init')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fileName,
        sizeBytes,
        fileHash,
        chunkSizeBytes: chunkSize
      });

    expect(initRes.status).toBe(201);
    const uploadId = initRes.body.uploadId;
    expect(initRes.body.totalChunks).toBe(totalChunks);

    // 2. Client uploads Chunks 1 and 2 successfully
    const mockRes1 = await request(app)
      .put(`/api/uploads/mock-s3-upload?uploadId=${uploadId}&partNumber=1&key=chaos`)
      .send(Buffer.alloc(chunkSize, '1'));
    await request(app)
      .post(`/api/uploads/${uploadId}/chunks/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ etag: mockRes1.body.etag });

    const mockRes2 = await request(app)
      .put(`/api/uploads/mock-s3-upload?uploadId=${uploadId}&partNumber=2&key=chaos`)
      .send(Buffer.alloc(chunkSize, '2'));
    await request(app)
      .post(`/api/uploads/${uploadId}/chunks/2/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ etag: mockRes2.body.etag });

    // -------------------------------------------------------------
    // SIMULATED NETWORK CRASH / DISCONNECT HERE
    // Client connection abruptly drops while chunk 3 was transferring.
    // Client reconnects after crash/refresh.
    // -------------------------------------------------------------

    // 3. Client calls status endpoint to discover state
    const statusRes = await request(app)
      .get(`/api/uploads/${uploadId}/status`)
      .set('Authorization', `Bearer ${token}`);

    expect(statusRes.status).toBe(200);
    expect(statusRes.body.completedChunks).toBe(2);
    expect(statusRes.body.completedChunkNumbers).toEqual([1, 2]);
    // Empirical proof: Resume finds exact missing chunks [3, 4, 5]
    expect(statusRes.body.missingChunkNumbers).toEqual([3, 4, 5]);
    expect(statusRes.body.progressPercent).toBe(40);

    // 4. Resume Phase: Client uploads only missing chunks [3, 4, 5] OUT OF ORDER (5 -> 4 -> 3)
    // Upload Chunk 5
    const mockRes5 = await request(app)
      .put(`/api/uploads/mock-s3-upload?uploadId=${uploadId}&partNumber=5&key=chaos`)
      .send(Buffer.alloc(chunkSize, '5'));
    await request(app)
      .post(`/api/uploads/${uploadId}/chunks/5/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ etag: mockRes5.body.etag });

    // Upload Chunk 4
    const mockRes4 = await request(app)
      .put(`/api/uploads/mock-s3-upload?uploadId=${uploadId}&partNumber=4&key=chaos`)
      .send(Buffer.alloc(chunkSize, '4'));
    await request(app)
      .post(`/api/uploads/${uploadId}/chunks/4/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ etag: mockRes4.body.etag });

    // Upload Chunk 3
    const mockRes3 = await request(app)
      .put(`/api/uploads/mock-s3-upload?uploadId=${uploadId}&partNumber=3&key=chaos`)
      .send(Buffer.alloc(chunkSize, '3'));
    await request(app)
      .post(`/api/uploads/${uploadId}/chunks/3/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ etag: mockRes3.body.etag });

    // 5. Query status post-resume
    const postResumeStatus = await request(app)
      .get(`/api/uploads/${uploadId}/status`)
      .set('Authorization', `Bearer ${token}`);

    expect(postResumeStatus.body.completedChunks).toBe(5);
    expect(postResumeStatus.body.missingChunkNumbers).toEqual([]);
    expect(postResumeStatus.body.isComplete).toBe(true);

    // 6. Finalize upload
    const finalizeRes = await request(app)
      .post(`/api/uploads/${uploadId}/finalize`)
      .set('Authorization', `Bearer ${token}`);

    expect(finalizeRes.status).toBe(200);
    expect(finalizeRes.body.status).toBe('complete');
  });
});
