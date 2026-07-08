import express from 'express';
import {
  getPlans,
  getCurrentPlan,
  changePlan,
  comparePlans,
} from '../controllers/planController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

// Public routes
router.get('/', getPlans);
router.get('/compare', comparePlans);

// Protected routes
router.use(protectOrApiKey);

router.get('/current', validate, getCurrentPlan);
router.put('/change', validate, changePlan);

export default router;
