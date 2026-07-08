import express from 'express';
import {
  createOdooLead,
  getOdooSettings,
  saveOdooSettings,
  testOdooConnection,
  testOdooLead,
} from '../controllers/odooIntegrationController.js';
import { protectOrApiKey } from '../middleware/auth.js';

const router = express.Router();

// Internal endpoint called by the flow webhook node — no auth required
router.post('/create-lead', createOdooLead);

// Protected settings & test endpoints
router.use(protectOrApiKey);
router.get('/settings', getOdooSettings);
router.post('/settings', saveOdooSettings);
router.post('/test-connection', testOdooConnection);
router.post('/test-lead', testOdooLead);

export default router;
