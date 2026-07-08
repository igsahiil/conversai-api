import express from 'express';
import {
  activateClientAddon,
  cancelClientAddon,
  getAITokenBalance,
  getAddonCatalog,
  getAddonEntitlements,
  purchaseAITokens,
} from '../controllers/addonController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

router.use(protectOrApiKey);

router.get('/catalog', validate, getAddonCatalog);
router.get('/entitlements', validate, getAddonEntitlements);
router.get('/ai-tokens', validate, getAITokenBalance);
router.post('/ai-tokens/purchase', validate, purchaseAITokens);
router.post('/:addonKey/activate', validate, activateClientAddon);
router.post('/:addonKey/cancel', validate, cancelClientAddon);

export default router;
