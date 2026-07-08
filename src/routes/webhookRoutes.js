import express from 'express';
import { verifyWebhook, handleWebhook } from '../controllers/webhookController.js';

const router = express.Router();

// Webhook verification (GET)
router.get('/', verifyWebhook);

// Webhook events (POST)
router.post('/', handleWebhook);

export default router;
