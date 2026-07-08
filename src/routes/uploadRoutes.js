import express from 'express';
import {
  uploadSingle,
  uploadMultiple,
  uploadFile,
  uploadFiles,
  deleteFile,
  getUserMedia,
  deleteUserMedia,
} from '../controllers/uploadController.js';
import { protectOrApiKey } from '../middleware/auth.js';

const router = express.Router();

router.post('/single', protectOrApiKey, uploadSingle, uploadFile);

router.post('/multiple', protectOrApiKey, uploadMultiple, uploadFiles);

router.delete('/:filename', protectOrApiKey, deleteFile);

// User media library routes
router.get('/media', protectOrApiKey, getUserMedia);
router.delete('/media/:id', protectOrApiKey, deleteUserMedia);

export default router;
