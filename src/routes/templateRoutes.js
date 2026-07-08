import express from 'express';
import {
  getTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  getTemplatesByClient,
  submitTemplateForApproval,
  syncTemplatesFromWhatsApp,
  getTemplateStats,
  createTemplateOnWhatsApp,
  getTemplateStatusFromWhatsApp,
  deleteTemplateFromWhatsApp,
} from '../controllers/templateController.js';
import { protectOrApiKey, authorize } from '../middleware/auth.js';
import {
  idParamValidator,
  paginationValidator,
  validate,
} from '../middleware/validator.js';

const router = express.Router();

// Protect all routes
router.use(protectOrApiKey);

// Main template routes
router
  .route('/')
  .get(paginationValidator, validate, getTemplates)
  .post(validate, createTemplate);

// Create template directly on WhatsApp
router.post('/create-whatsapp', validate, createTemplateOnWhatsApp);

// Sync templates from WhatsApp
router.post('/sync/:id', idParamValidator, validate, syncTemplatesFromWhatsApp);

// Get templates by client
router.get('/client/:id', idParamValidator, validate, getTemplatesByClient);

// Individual template routes
router
  .route('/:id')
  .get(idParamValidator, validate, getTemplate)
  .put(idParamValidator, validate, updateTemplate)
  .delete(idParamValidator, validate, deleteTemplate);

// Submit template for approval
router.post('/:id/submit', idParamValidator, validate, submitTemplateForApproval);

// Get template statistics
router.get('/:id/stats', idParamValidator, validate, getTemplateStats);

// Get template status from WhatsApp
router.get('/:id/whatsapp-status', idParamValidator, validate, getTemplateStatusFromWhatsApp);

// Delete template from WhatsApp
router.delete('/:id/whatsapp', idParamValidator, validate, deleteTemplateFromWhatsApp);

export default router;
