import app from './app';
import { config } from './config/env';
import { dynamoService } from './services/dynamoService';
import { cleanupSweepService } from './services/cleanupSweepService';
import { logger } from './utils/logger';

async function bootstrap() {
  await dynamoService.initializeTables();

  const server = app.listen(config.port, () => {
    logger.info(`Resilient File Storage Server listening on port ${config.port}`, {
      env: config.nodeEnv,
      instanceId: process.env.INSTANCE_ID || 'app-instance-local',
      useMockAws: config.useMockAws
    });
  });

  // Start background cleanup sweep interval
  const sweepInterval = setInterval(async () => {
    try {
      await cleanupSweepService.sweepExpiredUploads();
    } catch (err: any) {
      logger.error('Error during scheduled background cleanup sweep', { error: err.message });
    }
  }, config.cleanupSweepIntervalMs);

  const shutdown = () => {
    logger.info('Shutting down server gracefully...');
    clearInterval(sweepInterval);
    server.close(() => {
      logger.info('HTTP server closed.');
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch(err => {
  logger.error('Failed to bootstrap server', { error: err.message, stack: err.stack });
  process.exit(1);
});
