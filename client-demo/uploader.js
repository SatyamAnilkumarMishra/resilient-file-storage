/**
 * Standalone client demo for chunked, resumable multipart uploads.
 * Usage: node client-demo/uploader.js [--simulate-drop]
 */
const http = require('http');
const crypto = require('crypto');
const { setTimeout: sleep } = require('timers/promises');

const PORT = Number(process.env.PORT) || 3000;
const CHUNK_SIZE_BYTES = 5 * 1024 * 1024;
const TOTAL_CHUNKS = 3;

function httpRequest(targetUrl, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(targetUrl);
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method,
        headers,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let data;
          try {
            data = JSON.parse(raw);
          } catch {
            data = undefined;
          }
          resolve({ statusCode: res.statusCode, data, raw, headers: res.headers });
        });
      }
    );

    req.on('error', reject);
    if (body !== null && body !== undefined) {
      req.write(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function apiRequest(path, { method = 'GET', token = null, body = null } = {}) {
  const headers = {};
  if (body !== null && body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await httpRequest(`http://localhost:${PORT}${path}`, { method, headers, body });
  if (res.statusCode >= 400) {
    const detail = res.data ? JSON.stringify(res.data) : res.raw;
    throw new Error(`${method} ${path} failed (${res.statusCode}): ${detail}`);
  }
  return res;
}

async function uploadAndConfirmChunk({ uploadId, chunkNum, chunkUrl, buffer, token }) {
  const putRes = await httpRequest(chunkUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': buffer.length,
    },
    body: buffer,
  });

  if (putRes.statusCode >= 400) {
    throw new Error(`Chunk ${chunkNum} upload failed (${putRes.statusCode})`);
  }

  const etag = putRes.data?.etag;
  await apiRequest(`/api/uploads/${uploadId}/chunks/${chunkNum}/confirm`, {
    method: 'POST',
    token,
    body: { etag },
  });

  return etag;
}

function getChunkBuffer(fileBuffer, chunkNum, chunkSize) {
  const start = (chunkNum - 1) * chunkSize;
  const end = Math.min(start + chunkSize, fileBuffer.length);
  return fileBuffer.subarray(start, end);
}

async function runDemo() {
  const simulateDrop = process.argv.includes('--simulate-drop');
  console.log(`Resilient Uploader Demo (simulateDrop=${simulateDrop})`);

  const email = `uploader_${Date.now()}@demo.com`;
  console.log(`[1] Registering user: ${email}`);
  const regRes = await apiRequest('/api/auth/register', {
    method: 'POST',
    body: { email, password: 'demoPassword123' },
  });
  const token = regRes.data.token;
  console.log('    Authenticated, JWT obtained.');

  const totalSize = CHUNK_SIZE_BYTES * TOTAL_CHUNKS;
  const fileBuffer = Buffer.alloc(totalSize, 'X');
  const fileHash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

  console.log(
    `[2] Prepared demo_large_file.iso (${(totalSize / 1024 / 1024).toFixed(1)} MB, ${TOTAL_CHUNKS} chunks, sha256=${fileHash})`
  );

  console.log('[3] Initializing upload session');
  const initRes = await apiRequest('/api/uploads/init', {
    method: 'POST',
    token,
    body: {
      fileName: 'demo_large_file.iso',
      sizeBytes: totalSize,
      fileHash,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
    },
  });

  if (initRes.data.deduplicated) {
    console.log('    File deduplicated; upload skipped.');
    return;
  }

  const { uploadId, chunkUrls } = initRes.data;
  console.log(`    Session created: ${uploadId}`);

  if (simulateDrop) {
    console.log('[4] Uploading chunk 1');
    const etag1 = await uploadAndConfirmChunk({
      uploadId,
      chunkNum: 1,
      chunkUrl: chunkUrls[0].url,
      buffer: getChunkBuffer(fileBuffer, 1, CHUNK_SIZE_BYTES),
      token,
    });
    console.log(`    Chunk 1 confirmed (ETag: ${etag1})`);

    console.log('[!] Simulating network disconnect during chunk 2; waiting 2s before recovery...');
    await sleep(2000);

    console.log(`[5] Querying GET /api/uploads/${uploadId}/status`);
    const statusRes = await apiRequest(`/api/uploads/${uploadId}/status`, { token });
    const { progressPercent, completedChunks, totalChunks, completedChunkNumbers, missingChunkNumbers } =
      statusRes.data;

    console.log(
      `    Progress: ${progressPercent}% (${completedChunks}/${totalChunks}), completed=[${completedChunkNumbers.join(', ')}], missing=[${missingChunkNumbers.join(', ')}]`
    );

    for (const chunkNum of missingChunkNumbers) {
      const etag = await uploadAndConfirmChunk({
        uploadId,
        chunkNum,
        chunkUrl: chunkUrls[chunkNum - 1].url,
        buffer: getChunkBuffer(fileBuffer, chunkNum, CHUNK_SIZE_BYTES),
        token,
      });
      console.log(`    Chunk ${chunkNum} confirmed (ETag: ${etag})`);
    }
  } else {
    console.log('[4] Uploading all chunks');
    for (let chunkNum = 1; chunkNum <= TOTAL_CHUNKS; chunkNum++) {
      const etag = await uploadAndConfirmChunk({
        uploadId,
        chunkNum,
        chunkUrl: chunkUrls[chunkNum - 1].url,
        buffer: getChunkBuffer(fileBuffer, chunkNum, CHUNK_SIZE_BYTES),
        token,
      });
      console.log(`    Chunk ${chunkNum}/${TOTAL_CHUNKS} confirmed (ETag: ${etag})`);
    }
  }

  console.log('[6] Finalizing upload');
  const finalizeRes = await apiRequest(`/api/uploads/${uploadId}/finalize`, {
    method: 'POST',
    token,
  });

  console.log(
    `Upload finalized: fileId=${finalizeRes.data.fileId}, status=${finalizeRes.data.status}, s3Key=${finalizeRes.data.s3Key}`
  );
}

if (require.main === module) {
  runDemo().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

module.exports = { runDemo };
