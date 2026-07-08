import express from 'express';
import {
  getContacts,
  getContact,
  createContact,
  updateContact,
  deleteContact,
  blockContact,
  unblockContact,
  getContactStats,
  bulkUpdateContacts,
  bulkDeleteContacts,
  optInContact,
  optOutContact,
  addContactToSegment,
  removeContactFromSegment,
  exportContacts,
  importContacts,
  getContactSegments,
  getContactTags,
  recordContactPurchase,
  calculateEngagementScores,
  syncSingleContactProfile,
  syncAllContactProfiles,
} from '../controllers/contactController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

// Protect all routes
router.use(protectOrApiKey);

// Get all contacts with advanced filtering
router.get('/', validate, getContacts);

// Get contact statistics
router.get('/stats', validate, getContactStats);

// Get all segments
router.get('/segments', validate, getContactSegments);

// Get all tags
router.get('/tags', validate, getContactTags);

// Export contacts to CSV
router.get('/export', validate, exportContacts);

// Import contacts from CSV
router.post('/import', validate, importContacts);

// Bulk update contacts
router.put('/bulk', validate, bulkUpdateContacts);

// Bulk delete contacts
router.delete('/bulk', validate, bulkDeleteContacts);

// Calculate engagement scores
router.post('/calculate-engagement', validate, calculateEngagementScores);

// Sync all contact profiles from WhatsApp
router.post('/sync-all', validate, syncAllContactProfiles);

// Get single contact
router.get('/:id', validate, getContact);

// Create contact
router.post('/', validate, createContact);

// Update contact
router.put('/:id', validate, updateContact);

// Delete contact
router.delete('/:id', validate, deleteContact);

// Block contact
router.put('/:id/block', validate, blockContact);

// Unblock contact
router.put('/:id/unblock', validate, unblockContact);

// Opt-in contact for marketing
router.put('/:id/opt-in', validate, optInContact);

// Opt-out contact from marketing
router.put('/:id/opt-out', validate, optOutContact);

// Add contact to segment
router.put('/:id/segments', validate, addContactToSegment);

// Remove contact from segment
router.delete('/:id/segments/:segment', validate, removeContactFromSegment);

// Record purchase for contact
router.post('/:id/purchase', validate, recordContactPurchase);

// Sync single contact profile from WhatsApp
router.post('/:id/sync-profile', validate, syncSingleContactProfile);

export default router;
