import express from 'express';
import { debugCampaign, testCampaignExecution } from '../utils/debugCampaign.js';

const router = express.Router();

// Debug campaign
router.get('/debug-campaign/:id', async (req, res, next) => {
  try {
    const campaign = await debugCampaign(req.params.id);
    res.json({
      success: true,
      message: 'Campaign debug info logged to console',
      data: {
        campaignId: campaign._id,
        status: campaign.status,
        progress: campaign.progress,
        errorCount: campaign.errors.length,
      },
    });
  } catch (error) {
    next(error);
  }
});

// Test campaign execution
router.post('/test-campaign/:id', async (req, res, next) => {
  try {
    const campaign = await testCampaignExecution(req.params.id);
    res.json({
      success: true,
      message: 'Campaign test execution started',
      data: {
        campaignId: campaign._id,
        status: campaign.status,
        progress: campaign.progress,
      },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
