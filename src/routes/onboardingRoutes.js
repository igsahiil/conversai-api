import express from 'express';
import {
  saveOnboardingProgress,
  getOnboardingProgress,
  getOnboardingStatus,
  completeOnboarding,
  verifyWhatsAppConnection,
  sendPhoneVerificationOTP,
  verifyPhoneOTP,
  skipOnboardingStep,
} from '../controllers/onboardingController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

// All routes require authentication
router.use(protectOrApiKey);

// Get onboarding status
router.get('/status', validate, getOnboardingStatus);

// Get onboarding progress
router.get('/progress', validate, getOnboardingProgress);

// Save onboarding progress
router.post('/save-progress', validate, saveOnboardingProgress);

// Skip onboarding step
router.post('/skip-step', validate, skipOnboardingStep);

// Verify WhatsApp connection
router.post('/verify-whatsapp', validate, verifyWhatsAppConnection);

// Send phone verification OTP
router.post('/send-otp', validate, sendPhoneVerificationOTP);

// Verify phone OTP
router.post('/verify-otp', validate, verifyPhoneOTP);

// Complete onboarding
router.post('/complete', validate, completeOnboarding);

export default router;
