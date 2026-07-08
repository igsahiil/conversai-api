import express from 'express';
import {
  createWhatsAppFlow,
  deleteWhatsAppFlow,
  getWhatsAppFlow,
  getWhatsAppFlows,
  publishWhatsAppFlow,
  syncWhatsAppFlows,
  updateWhatsAppFlow,
} from '../controllers/whatsappFlowController.js';
import { authorize, protectOrApiKey } from '../middleware/auth.js';

const router = express.Router();

router.use(protectOrApiKey);

router
  .route('/')
  .get(getWhatsAppFlows)
  .post(authorize('admin', 'user', 'super-admin'), createWhatsAppFlow);

router.post('/sync', authorize('admin', 'user', 'super-admin'), syncWhatsAppFlows);

router
  .route('/:id')
  .get(getWhatsAppFlow)
  .put(authorize('admin', 'user', 'super-admin'), updateWhatsAppFlow)
  .delete(authorize('admin', 'user', 'super-admin'), deleteWhatsAppFlow);

router.post('/:id/publish', authorize('admin', 'user', 'super-admin'), publishWhatsAppFlow);

export default router;
