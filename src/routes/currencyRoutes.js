import express from 'express';
import { getCurrencies } from '../controllers/currencyController.js';
import { protectOrApiKey } from '../middleware/auth.js';

const router = express.Router();

router.use(protectOrApiKey);
router.get('/', getCurrencies);

export default router;
