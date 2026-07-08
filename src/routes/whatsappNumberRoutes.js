import express from 'express';
import {
  syncWhatsAppNumbers,
  getWhatsAppNumbers,
  getWhatsAppNumber,
  createWhatsAppNumber,
  updateWhatsAppNumber,
  deleteWhatsAppNumber,
  setDefaultWhatsAppNumber,
  getWhatsAppNumberStats,
} from '../controllers/whatsappNumberController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import {
  createWhatsAppNumberValidator,
  updateWhatsAppNumberValidator,
  idParamValidator,
  paginationValidator,
  validate,
} from '../middleware/validator.js';

const router = express.Router();

// Protect all routes
router.use(protectOrApiKey);

// Stats route
router.get('/stats', getWhatsAppNumberStats);

// Sync route
router.post('/sync', syncWhatsAppNumbers);
router.put('/:id/default', idParamValidator, validate, setDefaultWhatsAppNumber);

// CRUD routes
router
  .route('/')
  .get(paginationValidator, validate, getWhatsAppNumbers)
  .post(createWhatsAppNumberValidator, validate, createWhatsAppNumber);

router
  .route('/:id')
  .get(idParamValidator, validate, getWhatsAppNumber)
  .put(idParamValidator, updateWhatsAppNumberValidator, validate, updateWhatsAppNumber)
  .delete(idParamValidator, validate, deleteWhatsAppNumber);

export default router;
