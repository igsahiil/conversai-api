import express from 'express';
import { sendOTP, verifyOTP } from '../controllers/otpController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

// Protect all routes
router.use(protectOrApiKey);

// Send OTP to phone
router.post('/send', validate, sendOTP);

// Verify OTP code
router.post('/verify', validate, verifyOTP);

export default router;
