import express from 'express';
import {
  getAllSettings,
  getSettingsByCategory,
  getSetting,
  getDecryptedSetting,
  createOrUpdateSetting,
  updateSetting,
  bulkUpdateSettings,
  deleteSetting,
  initializeSettings,
  exportSettings,
  importSettings,
  resetSettings,
  testSettingConnection,
} from '../controllers/settingsController.js';
import { protectOrApiKey, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

// Protect all routes
router.use(protectOrApiKey);

// Initialize settings from environment (admin only)
router.post('/initialize', authorize('super-admin'), validate, initializeSettings);

// Export settings
router.get('/export', authorize('super-admin'), validate, exportSettings);

// Import settings (admin only)
router.post('/import', authorize('super-admin'), validate, importSettings);

// Reset settings to defaults (admin only)
router.post('/reset', authorize('super-admin'), validate, resetSettings);

// Bulk update settings
router.put('/bulk', authorize('super-admin'), validate, bulkUpdateSettings);

// Test setting connection
router.post('/test/:category', validate, testSettingConnection);

// Get settings by category
router.get('/category/:category', validate, getSettingsByCategory);

// Get all settings
router.get('/', validate, getAllSettings);

// Create or update setting
router.post('/', authorize('super-admin'), validate, createOrUpdateSetting);

// Get single setting
router.get('/:id', validate, getSetting);

// Get decrypted setting value (admin only)
router.get('/:id/decrypt', authorize('super-admin'), validate, getDecryptedSetting);

// Update setting
router.put('/:id', authorize('super-admin'), validate, updateSetting);

// Delete setting
router.delete('/:id', authorize('super-admin'), validate, deleteSetting);

export default router;
