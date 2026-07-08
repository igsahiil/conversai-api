import express from 'express';
import {
  getWABAAccounts,
  getPhoneNumbers,
  getPhoneNumberDetails,
  getPhoneNumberAnalytics,
  updatePhoneNumberSettings,
  getBusinessProfile,
  updateBusinessProfile,
} from '../controllers/wabaController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

// Protect all routes
router.use(protectOrApiKey);

// WABA Account routes
router.get('/accounts', validate, getWABAAccounts);

// Phone number routes
router.get('/phone-numbers', validate, getPhoneNumbers);
router.get('/phone-numbers/:phoneNumberId', validate, getPhoneNumberDetails);
router.put('/phone-numbers/:phoneNumberId', validate, updatePhoneNumberSettings);

// Phone number analytics
router.get('/phone-numbers/:phoneNumberId/analytics', validate, getPhoneNumberAnalytics);

// Business profile routes
router.get('/phone-numbers/:phoneNumberId/business-profile', validate, getBusinessProfile);
router.put('/phone-numbers/:phoneNumberId/business-profile', validate, updateBusinessProfile);

export default router;
