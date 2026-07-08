import express from 'express';
import {
  getCampaigns,
  getCampaign,
  createCampaign,
  updateCampaign,
  deleteCampaign,
  startCampaign,
  pauseCampaign,
  resumeCampaign,
  cancelCampaign,
  getCampaignStats,
  previewCampaign,
} from '../controllers/campaignController.js';
import { protectOrApiKey } from '../middleware/auth.js';

const router = express.Router();

// Protect all routes
router.use(protectOrApiKey);

// Campaign CRUD operations
router.route('/')
  .get(getCampaigns)
  .post(createCampaign);

router.route('/stats')
  .get(getCampaignStats);

router.route('/preview')
  .post(previewCampaign);

router.route('/:id')
  .get(getCampaign)
  .put(updateCampaign)
  .delete(deleteCampaign);

// Campaign control
router.route('/:id/start')
  .post(startCampaign);

router.route('/:id/pause')
  .post(pauseCampaign);

router.route('/:id/resume')
  .post(resumeCampaign);

router.route('/:id/cancel')
  .post(cancelCampaign);

export default router;
