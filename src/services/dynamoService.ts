import { docClient, rawDynamoClient } from '../config/aws';
import { CreateTableCommand, ListTablesCommand } from '@aws-sdk/client-dynamodb';
import {
  GetCommand,
  PutCommand,
  UpdateCommand,
  QueryCommand,
  DeleteCommand,
  ScanCommand,
  BatchWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { config } from '../config/env';
import { logger } from '../utils/logger';

export const TABLE_FILES = 'Files';
export const TABLE_UPLOAD_SESSIONS = 'UploadSessions';
export const TABLE_UPLOAD_CHUNKS = 'UploadChunks';
export const TABLE_USER_QUOTAS = 'UserQuotas';
export const TABLE_USERS = 'Users';

// In-Memory Storage for Mock Mode
class InMemoryDynamoDB {
  private files: Map<string, any> = new Map(); // fileId -> record
  private sessions: Map<string, any> = new Map(); // uploadId -> record
  private chunks: Map<string, any> = new Map(); // `uploadId#chunkNumber` -> record
  private quotas: Map<string, any> = new Map(); // ownerId -> record
  private users: Map<string, any> = new Map(); // userId / email -> record

  clear() {
    this.files.clear();
    this.sessions.clear();
    this.chunks.clear();
    this.quotas.clear();
    this.users.clear();
  }

  // Files
  putFile(file: any) {
    this.files.set(file.fileId, { ...file });
  }

  getFile(fileId: string) {
    const item = this.files.get(fileId);
    return item ? { ...item } : null;
  }

  queryFilesByHash(fileHash: string, ownerId: string) {
    const matches: any[] = [];
    for (const file of this.files.values()) {
      if (file.fileHash === fileHash && file.ownerId === ownerId && file.status === 'complete') {
        matches.push({ ...file });
      }
    }
    return matches;
  }

  queryFilesByOwner(ownerId: string) {
    const matches: any[] = [];
    for (const file of this.files.values()) {
      if (file.ownerId === ownerId && file.status !== 'deleted') {
        matches.push({ ...file });
      }
    }
    return matches;
  }

  updateFileStatus(fileId: string, status: string, updatedAt: string) {
    const file = this.files.get(fileId);
    if (file) {
      file.status = status;
      file.updatedAt = updatedAt;
      this.files.set(fileId, file);
    }
  }

  deleteFile(fileId: string) {
    this.files.delete(fileId);
  }

  // Upload Sessions
  putSession(session: any) {
    this.sessions.set(session.uploadId, { ...session });
  }

  getSession(uploadId: string) {
    const item = this.sessions.get(uploadId);
    return item ? { ...item } : null;
  }

  updateSessionStatus(uploadId: string, status: string) {
    const session = this.sessions.get(uploadId);
    if (session) {
      session.status = status;
      this.sessions.set(uploadId, session);
    }
  }

  scanExpiredSessions(nowEpoch: number) {
    const expired: any[] = [];
    for (const session of this.sessions.values()) {
      if (session.status === 'in_progress' && session.expiresAt <= nowEpoch) {
        expired.push({ ...session });
      }
    }
    return expired;
  }

  // Chunks
  putChunk(chunk: any) {
    const key = `${chunk.uploadId}#${chunk.chunkNumber}`;
    this.chunks.set(key, { ...chunk });
  }

  getChunk(uploadId: string, chunkNumber: number) {
    const key = `${uploadId}#${chunkNumber}`;
    const item = this.chunks.get(key);
    return item ? { ...item } : null;
  }

  queryChunksByUploadId(uploadId: string) {
    const matches: any[] = [];
    for (const chunk of this.chunks.values()) {
      if (chunk.uploadId === uploadId) {
        matches.push({ ...chunk });
      }
    }
    matches.sort((a, b) => a.chunkNumber - b.chunkNumber);
    return matches;
  }

  confirmChunk(uploadId: string, chunkNumber: number, etag: string, completedAt: string) {
    const key = `${uploadId}#${chunkNumber}`;
    const chunk = this.chunks.get(key) || {
      uploadId,
      chunkNumber,
      sizeBytes: 0,
    };
    chunk.status = 'complete';
    chunk.etag = etag;
    chunk.completedAt = completedAt;
    this.chunks.set(key, chunk);
  }

  deleteChunksForUpload(uploadId: string) {
    for (const [key, chunk] of this.chunks.entries()) {
      if (chunk.uploadId === uploadId) {
        this.chunks.delete(key);
      }
    }
  }

  // Quotas
  getQuota(ownerId: string) {
    return this.quotas.get(ownerId) || null;
  }

  putQuota(quota: any) {
    this.quotas.set(quota.ownerId, { ...quota });
  }

  atomicAddUsedQuota(ownerId: string, deltaBytes: number, maxQuotaBytes: number) {
    let quota = this.quotas.get(ownerId);
    if (!quota) {
      quota = {
        ownerId,
        storageUsedBytes: 0,
        reservedBytes: 0,
        maxQuotaBytes: maxQuotaBytes || config.defaultUserQuotaBytes,
        updatedAt: new Date().toISOString()
      };
    }

    const newUsed = Math.max(0, quota.storageUsedBytes + deltaBytes);
    if (deltaBytes > 0 && newUsed > quota.maxQuotaBytes) {
      throw new Error(`Storage quota exceeded for user ${ownerId}`);
    }

    quota.storageUsedBytes = newUsed;
    quota.updatedAt = new Date().toISOString();
    this.quotas.set(ownerId, quota);
    return quota;
  }

  // Users
  putUser(user: any) {
    this.users.set(user.userId, { ...user });
    this.users.set(`email#${user.email.toLowerCase()}`, { ...user });
  }

  getUserById(userId: string) {
    return this.users.get(userId) || null;
  }

  getUserByEmail(email: string) {
    return this.users.get(`email#${email.toLowerCase()}`) || null;
  }
}

export const inMemoryDb = new InMemoryDynamoDB();

export const dynamoService = {
  clearMemoryDb: () => inMemoryDb.clear(),

  async initializeTables(): Promise<void> {
    if (config.useMockAws) {
      logger.info('Using In-Memory DynamoDB engine');
      return;
    }
    try {
      const existing = await rawDynamoClient.send(new ListTablesCommand({}));
      const tableNames = existing.TableNames || [];
      logger.info('Connected to DynamoDB endpoint', { tableNames });
    } catch (err: any) {
      logger.warn('Failed to list DynamoDB tables, falling back to mock mode if appropriate', { error: err.message });
    }
  },

  // File Operations
  async createFile(file: any): Promise<void> {
    if (config.useMockAws) {
      inMemoryDb.putFile(file);
      return;
    }
    await docClient.send(new PutCommand({
      TableName: TABLE_FILES,
      Item: file
    }));
  },

  async getFile(fileId: string): Promise<any> {
    if (config.useMockAws) {
      return inMemoryDb.getFile(fileId);
    }
    const res = await docClient.send(new GetCommand({
      TableName: TABLE_FILES,
      Key: { fileId }
    }));
    return res.Item || null;
  },

  async findCompletedFileByHash(ownerId: string, fileHash: string): Promise<any> {
    if (config.useMockAws) {
      const files = inMemoryDb.queryFilesByHash(fileHash, ownerId);
      return files[0] || null;
    }
    const res = await docClient.send(new QueryCommand({
      TableName: TABLE_FILES,
      IndexName: 'fileHash-index',
      KeyConditionExpression: 'fileHash = :h',
      FilterExpression: 'ownerId = :o AND #st = :status',
      ExpressionAttributeNames: { '#st': 'status' },
      ExpressionAttributeValues: {
        ':h': fileHash,
        ':o': ownerId,
        ':status': 'complete'
      }
    }));
    return res.Items && res.Items.length > 0 ? res.Items[0] : null;
  },

  async listFilesByOwner(ownerId: string): Promise<any[]> {
    if (config.useMockAws) {
      return inMemoryDb.queryFilesByOwner(ownerId);
    }
    const res = await docClient.send(new QueryCommand({
      TableName: TABLE_FILES,
      IndexName: 'ownerId-index',
      KeyConditionExpression: 'ownerId = :o',
      FilterExpression: '#st <> :deleted',
      ExpressionAttributeNames: { '#st': 'status' },
      ExpressionAttributeValues: {
        ':o': ownerId,
        ':deleted': 'deleted'
      }
    }));
    return res.Items || [];
  },

  async updateFileStatus(fileId: string, status: string): Promise<void> {
    const updatedAt = new Date().toISOString();
    if (config.useMockAws) {
      inMemoryDb.updateFileStatus(fileId, status, updatedAt);
      return;
    }
    await docClient.send(new UpdateCommand({
      TableName: TABLE_FILES,
      Key: { fileId },
      UpdateExpression: 'SET #st = :st, updatedAt = :u',
      ExpressionAttributeNames: { '#st': 'status' },
      ExpressionAttributeValues: {
        ':st': status,
        ':u': updatedAt
      }
    }));
  },

  // Upload Session Operations
  async createUploadSession(session: any): Promise<void> {
    if (config.useMockAws) {
      inMemoryDb.putSession(session);
      return;
    }
    await docClient.send(new PutCommand({
      TableName: TABLE_UPLOAD_SESSIONS,
      Item: session
    }));
  },

  async getUploadSession(uploadId: string): Promise<any> {
    if (config.useMockAws) {
      return inMemoryDb.getSession(uploadId);
    }
    const res = await docClient.send(new GetCommand({
      TableName: TABLE_UPLOAD_SESSIONS,
      Key: { uploadId }
    }));
    return res.Item || null;
  },

  async updateSessionStatus(uploadId: string, status: string): Promise<void> {
    if (config.useMockAws) {
      inMemoryDb.updateSessionStatus(uploadId, status);
      return;
    }
    await docClient.send(new UpdateCommand({
      TableName: TABLE_UPLOAD_SESSIONS,
      Key: { uploadId },
      UpdateExpression: 'SET #st = :st',
      ExpressionAttributeNames: { '#st': 'status' },
      ExpressionAttributeValues: { ':st': status }
    }));
  },

  async findExpiredUploadSessions(): Promise<any[]> {
    const nowEpoch = Math.floor(Date.now() / 1000);
    if (config.useMockAws) {
      return inMemoryDb.scanExpiredSessions(nowEpoch);
    }
    const res = await docClient.send(new ScanCommand({
      TableName: TABLE_UPLOAD_SESSIONS,
      FilterExpression: '#st = :in_progress AND expiresAt <= :now',
      ExpressionAttributeNames: { '#st': 'status' },
      ExpressionAttributeValues: {
        ':in_progress': 'in_progress',
        ':now': nowEpoch
      }
    }));
    return res.Items || [];
  },

  // Chunk Operations
  async saveChunkRecord(chunk: any): Promise<void> {
    if (config.useMockAws) {
      inMemoryDb.putChunk(chunk);
      return;
    }
    await docClient.send(new PutCommand({
      TableName: TABLE_UPLOAD_CHUNKS,
      Item: chunk
    }));
  },

  async confirmChunk(uploadId: string, chunkNumber: number, etag: string): Promise<void> {
    const completedAt = new Date().toISOString();
    if (config.useMockAws) {
      inMemoryDb.confirmChunk(uploadId, chunkNumber, etag, completedAt);
      return;
    }
    await docClient.send(new UpdateCommand({
      TableName: TABLE_UPLOAD_CHUNKS,
      Key: { uploadId, chunkNumber },
      UpdateExpression: 'SET #st = :st, etag = :etag, completedAt = :c',
      ExpressionAttributeNames: { '#st': 'status' },
      ExpressionAttributeValues: {
        ':st': 'complete',
        ':etag': etag,
        ':c': completedAt
      }
    }));
  },

  async getChunksForUpload(uploadId: string): Promise<any[]> {
    if (config.useMockAws) {
      return inMemoryDb.queryChunksByUploadId(uploadId);
    }
    const res = await docClient.send(new QueryCommand({
      TableName: TABLE_UPLOAD_CHUNKS,
      KeyConditionExpression: 'uploadId = :u',
      ExpressionAttributeValues: { ':u': uploadId }
    }));
    return res.Items || [];
  },

  // Quota Operations
  async getUserQuota(ownerId: string): Promise<any> {
    if (config.useMockAws) {
      return inMemoryDb.getQuota(ownerId);
    }
    const res = await docClient.send(new GetCommand({
      TableName: TABLE_USER_QUOTAS,
      Key: { ownerId }
    }));
    return res.Item || null;
  },

  async putQuota(quota: any): Promise<void> {
    if (config.useMockAws) {
      inMemoryDb.putQuota(quota);
      return;
    }
    await docClient.send(new PutCommand({
      TableName: TABLE_USER_QUOTAS,
      Item: quota
    }));
  },

  async addUsedQuota(ownerId: string, deltaBytes: number): Promise<any> {
    if (config.useMockAws) {
      return inMemoryDb.atomicAddUsedQuota(ownerId, deltaBytes, config.defaultUserQuotaBytes);
    }
    const now = new Date().toISOString();
    const res = await docClient.send(new UpdateCommand({
      TableName: TABLE_USER_QUOTAS,
      Key: { ownerId },
      UpdateExpression: 'ADD storageUsedBytes :delta SET updatedAt = :u, maxQuotaBytes = if_not_exists(maxQuotaBytes, :defaultMax)',
      ExpressionAttributeValues: {
        ':delta': deltaBytes,
        ':u': now,
        ':defaultMax': config.defaultUserQuotaBytes
      },
      ReturnValues: 'ALL_NEW'
    }));
    return res.Attributes;
  },

  // User Operations
  async createUser(user: any): Promise<void> {
    if (config.useMockAws) {
      inMemoryDb.putUser(user);
      return;
    }
    await docClient.send(new PutCommand({
      TableName: TABLE_USERS,
      Item: user
    }));
  },

  async getUserByEmail(email: string): Promise<any> {
    if (config.useMockAws) {
      return inMemoryDb.getUserByEmail(email);
    }
    const res = await docClient.send(new QueryCommand({
      TableName: TABLE_USERS,
      IndexName: 'email-index',
      KeyConditionExpression: 'email = :e',
      ExpressionAttributeValues: { ':e': email.toLowerCase() }
    }));
    return res.Items && res.Items.length > 0 ? res.Items[0] : null;
  },

  async getUserById(userId: string): Promise<any> {
    if (config.useMockAws) {
      return inMemoryDb.getUserById(userId);
    }
    const res = await docClient.send(new GetCommand({
      TableName: TABLE_USERS,
      Key: { userId }
    }));
    return res.Item || null;
  }
};
