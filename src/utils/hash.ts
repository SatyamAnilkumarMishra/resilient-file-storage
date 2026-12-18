import crypto from 'crypto';

export function calculateSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function generateEtag(buffer: Buffer): string {
  // S3 ETag for a single part is typically MD5 hex wrapped in quotes
  const md5Hex = crypto.createHash('md5').update(buffer).digest('hex');
  return `"${md5Hex}"`;
}
