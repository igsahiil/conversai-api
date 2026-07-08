import express from 'express';
import {
  addTagToConversation,
  removeTagFromConversation,
  updateConversationTags,
  getConversationTags,
  getAllConversationTags,
  bulkAddTags,
  bulkRemoveTags,
} from '../controllers/conversationTagController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

// All routes are protected
router.use(protectOrApiKey);

// Single conversation tag operations
router.post('/conversations/:id/tags', validate, addTagToConversation);
router.get('/conversations/:id/tags', validate, getConversationTags);
router.put('/conversations/:id/tags', validate, updateConversationTags);
router.delete('/conversations/:id/tags/:tag', validate, removeTagFromConversation);

// Bulk tag operations
router.post('/conversations/bulk-tags', validate, bulkAddTags);
router.delete('/conversations/bulk-tags', validate, bulkRemoveTags);

// Get all tags for a client
router.get('/conversations/tags', validate, getAllConversationTags);

export default router;
