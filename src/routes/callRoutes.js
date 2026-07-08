import express from 'express';
import {
  acceptCall,
  claimCall,
  getCallingSettings,
  getHistory,
  getQueue,
  preAcceptCall,
  rejectCall,
  requestOutboundPermission,
  startOutboundCall,
  terminateCall,
  updateCallingSettings,
} from '../controllers/callController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

router.use(protectOrApiKey);

router.get('/queue', validate, getQueue);
router.get('/history', validate, getHistory);
router.post('/outbound/request-permission', validate, requestOutboundPermission);
router.post('/outbound/start', validate, startOutboundCall);
router.get('/settings/:phoneNumberId', validate, getCallingSettings);
router.put('/settings/:phoneNumberId', validate, updateCallingSettings);
router.post('/:id/claim', validate, claimCall);
router.post('/:id/pre-accept', validate, preAcceptCall);
router.post('/:id/accept', validate, acceptCall);
router.post('/:id/reject', validate, rejectCall);
router.post('/:id/terminate', validate, terminateCall);

export default router;
