import express from 'express';
import { sendFileMessage, sendTemplateWithFile, upload } from '../controllers/fileMessageController.js';
import {
  getConversations,
  getConversation,
  getOrCreateConversation,
  getConversationMessages,
  sendTextMessage,
  sendMediaMessage,
  sendTemplateMessage,
  markConversationAsRead,
  archiveConversation,
  unarchiveConversation,
  assignConversation,
  unassignConversation,
  updateConversationState,
  getConversationEvents,
  bulkAssignConversations,
  getMyAssignedConversations,
  getChatStats,
  getChatWindowStatus,
  getClientMessage,
  getClientMessages,
  getRecentMessages,
  sendFirstTemplateMessage,
  sendTypingIndicator,
  getUnreadCount,
  getSavedReplies,
  createSavedReply,
  updateSavedReply,
  deleteSavedReply,
  renderSavedReply,
} from '../controllers/chatController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

// Protect all routes
router.use(protectOrApiKey);

// Get unread count (must be before /conversations/:id routes)
router.get('/conversations/unread-count', validate, getUnreadCount);

router.route('/saved-replies')
  .get(validate, getSavedReplies)
  .post(validate, createSavedReply);

router.route('/saved-replies/:id')
  .put(validate, updateSavedReply)
  .delete(validate, deleteSavedReply);

router.post('/saved-replies/:id/render', validate, renderSavedReply);

// Get my assigned conversations
router.get('/conversations/my-assignments', validate, getMyAssignedConversations);

// Bulk assign conversations
router.post('/conversations/bulk-assign', validate, bulkAssignConversations);

// Get all conversations
router.get('/conversations', validate, getConversations);

// Get or create conversation (Start Chat)
router.post('/conversations/get-or-create', validate, getOrCreateConversation);

// Get chat statistics
router.get('/stats', validate, getChatStats);

// Check chat window status
router.get('/window-status', validate, getChatWindowStatus);

// Debug - Get recent messages from database
router.get('/debug/messages', validate, getRecentMessages);

// Get all messages for a client
router.get('/messages', validate, getClientMessages);

// Get single message for a client
router.get('/messages/:id', validate, getClientMessage);

// Get single conversation
router.get('/conversations/:id', validate, getConversation);

// Get messages for a conversation
router.get('/conversations/:id/messages', validate, getConversationMessages);

// Get conversation timeline
router.get('/conversations/:id/events', validate, getConversationEvents);

// Mark conversation as read
router.put('/conversations/:id/read', validate, markConversationAsRead);

// Send typing indicator
router.post('/conversations/:id/typing', validate, sendTypingIndicator);

// Archive conversation
router.put('/conversations/:id/archive', validate, archiveConversation);

// Unarchive conversation
router.put('/conversations/:id/unarchive', validate, unarchiveConversation);

// Assign conversation
router.put('/conversations/:id/assign', validate, assignConversation);

// Unassign conversation
router.put('/conversations/:id/unassign', validate, unassignConversation);

// Update inbox state
router.patch('/conversations/:id/state', validate, updateConversationState);

// Send text message
router.post('/send/text', validate, sendTextMessage);

// Send media message
router.post('/send/media', validate, sendMediaMessage);

// Upload & send file via WhatsApp (multipart/form-data)
router.post('/send/file', upload.single('file'), sendFileMessage);

// Send template message (JSON body — existing)
router.post('/send/template', validate, sendTemplateMessage);

// Send template with optional file attachment (multipart/form-data — for Odoo/external)
router.post('/send/template-file', upload.single('file'), sendTemplateWithFile);

router.post('/send/first-template', validate, sendFirstTemplateMessage);

export default router;
