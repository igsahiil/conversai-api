import express from 'express';
import {
  createWaGroup,
  getWaGroups,
  getWaGroup,
  syncWaGroup,
  updateWaGroup,
  deleteWaGroup,
  getParticipants,
  addParticipants,
  removeParticipants,
  promoteAdmins,
  demoteAdmins,
  sendTextMessage,
  sendTemplateMessage,
  sendMediaMessage,
  getGroupIcon,
  setGroupIcon,
  leaveWaGroup,
} from '../controllers/waGroupController.js';
import { protectOrApiKey } from '../middleware/auth.js';

const router = express.Router();

router.use(protectOrApiKey);

// CRUD
router.route('/')
  .get(getWaGroups)
  .post(createWaGroup);

router.route('/:id')
  .get(getWaGroup)
  .put(updateWaGroup)
  .delete(deleteWaGroup);

// Sync from Meta API
router.post('/:id/sync', syncWaGroup);

// Participants
router.route('/:id/participants')
  .get(getParticipants)
  .post(addParticipants)
  .delete(removeParticipants);

// Admins
router.route('/:id/admins')
  .post(promoteAdmins)
  .delete(demoteAdmins);

// Messaging
router.post('/:id/messages/text', sendTextMessage);
router.post('/:id/messages/template', sendTemplateMessage);
router.post('/:id/messages/media', sendMediaMessage);

// Group icon
router.route('/:id/icon')
  .get(getGroupIcon)
  .post(setGroupIcon);

// Leave group
router.post('/:id/leave', leaveWaGroup);

export default router;
