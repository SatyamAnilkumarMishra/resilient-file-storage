import { Router } from 'express';
import { fileController } from '../controllers/fileController';
import { authMiddleware } from '../middlewares/authMiddleware';

const router = Router();

router.get('/', authMiddleware, fileController.listFiles);
router.get('/quota/usage', authMiddleware, fileController.getQuota);
router.get('/download-mock', fileController.downloadMockFile);
router.get('/:fileId', authMiddleware, fileController.getFileDetails);
router.delete('/:fileId', authMiddleware, fileController.deleteFile);

export default router;
