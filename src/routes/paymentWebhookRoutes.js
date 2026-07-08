import express from 'express';
import { handlePaymentWebhook } from '../controllers/systemAdminController.js';

const router = express.Router();

router.post('/razorpay', handlePaymentWebhook);
router.post('/stripe', handlePaymentWebhook);
router.post('/paypal', handlePaymentWebhook);

export default router;
