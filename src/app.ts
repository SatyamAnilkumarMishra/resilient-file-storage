import express from 'express';
import cors from 'cors';
import path from 'path';
import authRoutes from './routes/authRoutes';
import uploadRoutes from './routes/uploadRoutes';
import fileRoutes from './routes/fileRoutes';
import { rateLimiterMiddleware } from './middlewares/rateLimiterMiddleware';
import { errorHandler } from './middlewares/errorHandler';
import { cleanupSweepService } from './services/cleanupSweepService';

const app = express();

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(rateLimiterMiddleware);
app.use(express.static(path.join(__dirname, '../public')));

// Health check endpoint (returns instance identifier for load balance verification)
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    instanceId: process.env.INSTANCE_ID || 'app-instance-local',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime())
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/files', fileRoutes);

// Admin / Background Cleanup Sweep trigger endpoint
app.post('/api/admin/sweep-cleanup', async (req, res, next) => {
  try {
    const count = await cleanupSweepService.sweepExpiredUploads();
    res.status(200).json({ message: 'Cleanup sweep completed', abortedSessionsCount: count });
  } catch (err) {
    next(err);
  }
});

// Error handling middleware
app.use(errorHandler);

export default app;
