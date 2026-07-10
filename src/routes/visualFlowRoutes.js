import express from 'express';
import {
  createVisualFlow,
  getVisualFlows,
  getVisualFlow,
  updateVisualFlow,
  deleteVisualFlow,
  publishVisualFlow,
  createFlowVersion,
  getFlowAnalytics,
  testFlow,
  startFlowForUser,
} from '../controllers/visualFlowController.js';
import { protectOrApiKey, authorize } from '../middleware/auth.js';

const router = express.Router();

// Flow CRUD routes
router
  .route('/')
  .get(protectOrApiKey, getVisualFlows)
  .post(protectOrApiKey, authorize('admin', 'user', 'super-admin'), createVisualFlow);

router
  .route('/:id')
  .get(protectOrApiKey, getVisualFlow)
  .put(protectOrApiKey, authorize('admin', 'user', 'super-admin'), updateVisualFlow)
  .delete(protectOrApiKey, authorize('admin', 'user', 'super-admin'), deleteVisualFlow);

// Flow actions
router.post('/:id/publish', protectOrApiKey, authorize('admin', 'user', 'super-admin'), publishVisualFlow);
router.post('/:id/version', protectOrApiKey, authorize('admin', 'user', 'super-admin'), createFlowVersion);
router.get('/:id/analytics', protectOrApiKey, getFlowAnalytics);
router.post('/:id/test', protectOrApiKey, authorize('admin', 'user', 'super-admin'), testFlow);
router.post('/:id/start', protectOrApiKey, authorize('admin', 'user', 'super-admin'), startFlowForUser);

export default router;
