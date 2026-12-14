import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { authService } from '../services/authService';
import { dynamoService } from '../services/dynamoService';
import { config } from '../config/env';

export const authController = {
  async register(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const { email, password } = req.body;
      const result = await authService.register(email, password);
      res.status(201).json({
        message: 'User registered successfully',
        token: result.token,
        user: result.user
      });
    } catch (err) {
      next(err);
    }
  },

  async login(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const { email, password } = req.body;
      const result = await authService.login(email, password);
      res.status(200).json({
        message: 'Login successful',
        token: result.token,
        user: result.user
      });
    } catch (err) {
      next(err);
    }
  },

  async getProfile(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const user = req.user!;
      const quota = await dynamoService.getUserQuota(user.userId);
      res.status(200).json({
        user,
        quota: quota || {
          ownerId: user.userId,
          storageUsedBytes: 0,
          maxQuotaBytes: config.defaultUserQuotaBytes
        }
      });
    } catch (err) {
      next(err);
    }
  }
};
