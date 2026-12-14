import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

export const config = {
  port: envInt('PORT', 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || 'super_secret_jwt_key_resilient_storage_2026',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '24h',

  defaultChunkSizeBytes: envInt('DEFAULT_CHUNK_SIZE_BYTES', 5 * 1024 * 1024),
  defaultUserQuotaBytes: envInt('DEFAULT_USER_QUOTA_BYTES', 5 * 1024 * 1024 * 1024),
  uploadExpirationHours: envInt('UPLOAD_EXPIRATION_HOURS', 24),
  cleanupSweepIntervalMs: envInt('CLEANUP_SWEEP_INTERVAL_MS', 300_000),

  awsRegion: process.env.AWS_REGION || 'us-east-1',
  awsAccessKeyId: process.env.AWS_ACCESS_KEY_ID || 'mock_access_key',
  awsSecretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'mock_secret_key',
  s3BucketName: process.env.S3_BUCKET_NAME || 'resilient-storage-bucket',

  dynamoEndpoint: process.env.DYNAMODB_ENDPOINT || undefined,
  s3Endpoint: process.env.S3_ENDPOINT || undefined,
  useMockAws:
    process.env.USE_MOCK_AWS === 'true' ||
    (!process.env.AWS_ACCESS_KEY_ID && !process.env.DYNAMODB_ENDPOINT),
};
