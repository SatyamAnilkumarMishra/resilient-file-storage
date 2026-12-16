/**
 * Concurrent Latency & Throughput Benchmark Script
 * Measures p50, p95, p99 latency for chunk confirmations and upload finalizations.
 */
const http = require('http');

const PORT = process.env.PORT || 3000;
const BASE_URL = `http://localhost:${PORT}`;

function makeRequest(options, body = null) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        const durationMs = Date.now() - start;
        try {
          const parsed = data ? JSON.parse(data) : {};
          resolve({ statusCode: res.statusCode, data: parsed, durationMs, headers: res.headers });
        } catch (e) {
          resolve({ statusCode: res.statusCode, raw: data, durationMs, headers: res.headers });
        }
      });
    });

    req.on('error', err => reject(err));
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

function calculatePercentile(latencies, percentile) {
  if (latencies.length === 0) return 0;
  const sorted = [...latencies].sort((a, b) => a - b);
  const index = Math.ceil((percentile / 100) * sorted.length) - 1;
  return sorted[Math.max(0, index)];
}

async function runLoadBenchmark() {
  console.log('===========================================================');
  console.log(' Starting Resilient File Storage Concurrent Benchmark ');
  console.log('===========================================================');

  // 1. Register User & Login
  const authPayload = JSON.stringify({ email: `load_${Date.now()}@benchmark.com`, password: 'benchmarkPass123' });
  const regRes = await makeRequest({
    hostname: 'localhost',
    port: PORT,
    path: '/api/auth/register',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(authPayload) }
  }, authPayload);

  if (regRes.statusCode !== 201) {
    console.error('Failed to register benchmark user:', regRes);
    process.exit(1);
  }

  const token = regRes.data.token;
  const numVirtualUsers = 20;
  const chunksPerUser = 5;
  const chunkSize = 5 * 1024 * 1024;
  const totalSizeBytes = chunkSize * chunksPerUser;

  console.log(`\nSimulating ${numVirtualUsers} concurrent upload sessions (${chunksPerUser} chunks each)...`);

  const initLatencies = [];
  const chunkLatencies = [];
  const finalizeLatencies = [];
  let successfulUploads = 0;

  const startTime = Date.now();

  const userPromises = Array.from({ length: numVirtualUsers }).map(async (_, userIdx) => {
    const fileHash = `hash_user_${userIdx}_${Date.now()}`;
    const initPayload = JSON.stringify({
      fileName: `bench_file_${userIdx}.dat`,
      sizeBytes: totalSizeBytes,
      fileHash,
      chunkSizeBytes: chunkSize
    });

    // Initiate Upload
    const initRes = await makeRequest({
      hostname: 'localhost',
      port: PORT,
      path: '/api/uploads/init',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        'Content-Length': Buffer.byteLength(initPayload)
      }
    }, initPayload);

    initLatencies.push(initRes.durationMs);

    if (initRes.statusCode !== 201) {
      console.error(`User ${userIdx} init failed`, initRes);
      return;
    }

    const uploadId = initRes.data.uploadId;

    // Parallel Chunk Confirmations
    const chunkPromises = Array.from({ length: chunksPerUser }).map(async (_, cIdx) => {
      const chunkNum = cIdx + 1;
      const confirmPayload = JSON.stringify({ etag: `"bench_etag_${userIdx}_${chunkNum}"` });

      const confirmRes = await makeRequest({
        hostname: 'localhost',
        port: PORT,
        path: `/api/uploads/${uploadId}/chunks/${chunkNum}/confirm`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'Content-Length': Buffer.byteLength(confirmPayload)
        }
      }, confirmPayload);

      chunkLatencies.push(confirmRes.durationMs);
    });

    await Promise.all(chunkPromises);

    // Finalize Upload
    const finalizeRes = await makeRequest({
      hostname: 'localhost',
      port: PORT,
      path: `/api/uploads/${uploadId}/finalize`,
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Length': 0
      }
    });

    finalizeLatencies.push(finalizeRes.durationMs);

    if (finalizeRes.statusCode === 200) {
      successfulUploads++;
    }
  });

  await Promise.all(userPromises);

  const totalTimeMs = Date.now() - startTime;
  const totalRequests = initLatencies.length + chunkLatencies.length + finalizeLatencies.length;
  const rps = ((totalRequests / totalTimeMs) * 1000).toFixed(2);

  console.log('\n===========================================================');
  console.log(' BENCHMARK RESULTS ');
  console.log('===========================================================');
  console.log(`Total Virtual Users:      ${numVirtualUsers}`);
  console.log(`Total Completed Uploads:  ${successfulUploads} / ${numVirtualUsers}`);
  console.log(`Total API Requests:       ${totalRequests}`);
  console.log(`Total Benchmark Duration: ${totalTimeMs} ms`);
  console.log(`Overall Throughput:       ${rps} req/sec`);
  console.log('-----------------------------------------------------------');
  console.log(' Chunk Confirmation Latency:');
  console.log(`   p50 Latency:           ${calculatePercentile(chunkLatencies, 50)} ms`);
  console.log(`   p95 Latency:           ${calculatePercentile(chunkLatencies, 95)} ms`);
  console.log(`   p99 Latency:           ${calculatePercentile(chunkLatencies, 99)} ms`);
  console.log('-----------------------------------------------------------');
  console.log(' Finalization Latency:');
  console.log(`   p50 Latency:           ${calculatePercentile(finalizeLatencies, 50)} ms`);
  console.log(`   p95 Latency:           ${calculatePercentile(finalizeLatencies, 95)} ms`);
  console.log(`   p99 Latency:           ${calculatePercentile(finalizeLatencies, 99)} ms`);
  console.log('===========================================================');
}

if (require.main === module) {
  runLoadBenchmark().catch(console.error);
}

module.exports = { runLoadBenchmark };
