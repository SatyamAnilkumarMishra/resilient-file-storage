"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.uploadController = void 0;
const uploadService_1 = require("../services/uploadService");
const s3Service_1 = require("../services/s3Service");
const logger_1 = require("../utils/logger");
exports.uploadController = {
    async initiate(req, res, next) {
        try {
            const ownerId = req.user.userId;
            const { fileName, sizeBytes, fileHash, contentType, chunkSizeBytes } = req.body;
            const result = await uploadService_1.uploadService.initiateUploadSession(ownerId, fileName, sizeBytes, fileHash, contentType, chunkSizeBytes);
            res.status(201).json(result);
        }
        catch (err) {
            next(err);
        }
    },
    async getPartUrl(req, res, next) {
        try {
            const ownerId = req.user.userId;
            const { uploadId, chunkNumber } = req.params;
            const partNum = parseInt(chunkNumber, 10);
            const url = await uploadService_1.uploadService.getPresignedPartUrl(uploadId, partNum, ownerId);
            res.status(200).json({ uploadId, chunkNumber: partNum, presignedUrl: url });
        }
        catch (err) {
            next(err);
        }
    },
    async confirmChunk(req, res, next) {
        try {
            const ownerId = req.user.userId;
            const { uploadId, chunkNumber } = req.params;
            const { etag } = req.body;
            const partNum = parseInt(chunkNumber, 10);
            const result = await uploadService_1.uploadService.confirmChunkUpload(uploadId, partNum, etag, ownerId);
            res.status(200).json(result);
        }
        catch (err) {
            next(err);
        }
    },
    async getStatus(req, res, next) {
        try {
            const ownerId = req.user.userId;
            const { uploadId } = req.params;
            const status = await uploadService_1.uploadService.getUploadStatus(uploadId, ownerId);
            res.status(200).json(status);
        }
        catch (err) {
            next(err);
        }
    },
    async finalize(req, res, next) {
        try {
            const ownerId = req.user.userId;
            const { uploadId } = req.params;
            const result = await uploadService_1.uploadService.finalizeUpload(uploadId, ownerId);
            res.status(200).json(result);
        }
        catch (err) {
            next(err);
        }
    },
    // Mock S3 Endpoint for direct binary part uploads during local testing
    async mockS3Upload(req, res, next) {
        try {
            const uploadId = req.query.uploadId;
            const partNumber = parseInt(req.query.partNumber, 10);
            const chunks = [];
            req.on('data', chunk => chunks.push(chunk));
            req.on('end', () => {
                const buffer = Buffer.concat(chunks);
                const etag = s3Service_1.inMemoryS3.savePart(uploadId, partNumber, buffer);
                logger_1.logger.info('Mock S3 received chunk upload', { uploadId, partNumber, size: buffer.length, etag });
                res.setHeader('ETag', etag);
                res.status(200).json({ etag, message: 'Chunk saved to mock S3' });
            });
        }
        catch (err) {
            next(err);
        }
    }
};
//# sourceMappingURL=uploadController.js.map