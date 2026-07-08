import express from 'express';
import {
  createWalletRechargeOrder,
  getWallet,
  getWalletRates,
  getWalletTransactions,
  verifyWalletRecharge,
} from '../controllers/walletController.js';
import { protectOrApiKey } from '../middleware/auth.js';

const router = express.Router();

router.use(protectOrApiKey);

router.get('/', getWallet);
router.get('/transactions', getWalletTransactions);
router.get('/rates', getWalletRates);
router.post('/recharge/order', createWalletRechargeOrder);
router.post('/recharge/verify', verifyWalletRecharge);

export default router;
