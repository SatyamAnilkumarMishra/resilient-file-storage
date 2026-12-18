import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { dynamoService } from './dynamoService';
import { config } from '../config/env';
import { AuthUserPayload, UserRecord } from '../models/types';
import { logger } from '../utils/logger';

export const authService = {
  async register(email: string, password: string): Promise<{ token: string; user: AuthUserPayload }> {
    if (!email || !password || password.length < 6) {
      throw new Error('Valid email and password (at least 6 characters) are required.');
    }

    const existingUser = await dynamoService.getUserByEmail(email);
    if (existingUser) {
      throw new Error(`User with email ${email} already exists.`);
    }

    const userId = uuidv4();
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);
    const createdAt = new Date().toISOString();

    const userRecord: UserRecord = {
      userId,
      email: email.toLowerCase(),
      passwordHash,
      createdAt
    };

    await dynamoService.createUser(userRecord);

    const token = this.generateToken({ userId, email: userRecord.email });

    logger.info('User registered successfully', { userId, email: userRecord.email });

    return {
      token,
      user: { userId, email: userRecord.email }
    };
  },

  async login(email: string, password: string): Promise<{ token: string; user: AuthUserPayload }> {
    if (!email || !password) {
      throw new Error('Email and password are required.');
    }

    const userRecord = await dynamoService.getUserByEmail(email);
    if (!userRecord) {
      throw new Error('Invalid email or password credentials.');
    }

    const isMatch = await bcrypt.compare(password, userRecord.passwordHash);
    if (!isMatch) {
      throw new Error('Invalid email or password credentials.');
    }

    const token = this.generateToken({ userId: userRecord.userId, email: userRecord.email });

    logger.info('User logged in successfully', { userId: userRecord.userId, email: userRecord.email });

    return {
      token,
      user: { userId: userRecord.userId, email: userRecord.email }
    };
  },

  generateToken(payload: AuthUserPayload): string {
    return jwt.sign(payload, config.jwtSecret, { expiresIn: config.jwtExpiresIn as any });
  },

  verifyToken(token: string): AuthUserPayload {
    return jwt.verify(token, config.jwtSecret) as AuthUserPayload;
  }
};
