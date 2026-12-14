import { Router } from 'express';
import { uploadController } from '../controllers/uploadController';
import { authMiddleware } from '../middlewares/authMiddleware';

const router = Router();

router.post('/init', authMiddleware, uploadController.initiate);
router.get('/:uploadId/part-url/:chunkNumber', authMiddleware, uploadController.getPartUrl);
router.post('/:uploadId/chunks/:chunkNumber/confirm', authMiddleware, uploadController.confirmChunk);
router.get('/:uploadId/status', authMiddleware, uploadController.getStatus);
router.post('/:uploadId/finalize', authMiddleware, uploadController.finalize);

// Mock S3 direct part upload simulation route
router.put('/mock-s3-upload', uploadController.mockS3Upload);

export default router;
