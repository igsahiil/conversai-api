import express from 'express';
import { getClientDashboard } from '../controllers/dashboardController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

router.use(protectOrApiKey);

router.get('/client', validate, getClientDashboard);

export default router;
