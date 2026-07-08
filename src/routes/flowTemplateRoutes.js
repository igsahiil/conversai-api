import express from 'express';
import {
  getFlowTemplates,
  installFlowTemplates,
  getInstalledTemplates,
  deleteInstalledTemplates,
} from '../controllers/flowTemplateController.js';
import { protectOrApiKey, authorize } from '../middleware/auth.js';

const router = express.Router();

// Get all available templates
router.get('/', protectOrApiKey, getFlowTemplates);

// Install templates
router.post('/install', protectOrApiKey, authorize('admin', 'user', 'super-admin'), installFlowTemplates);

// Get installed templates
router.get('/installed', protectOrApiKey, getInstalledTemplates);

// Delete installed templates
router.delete('/installed', protectOrApiKey, authorize('admin', 'user', 'super-admin'), deleteInstalledTemplates);

export default router;
