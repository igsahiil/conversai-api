import express from 'express';
import {
  getGroups,
  getGroup,
  createGroup,
  updateGroup,
  deleteGroup,
  getGroupContacts,
  addContactToGroup,
  removeContactFromGroup,
  bulkAddContactsToGroup,
  bulkRemoveContactsFromGroup,
  getContactGroups,
  updateGroupStats,
  applyGroupCriteria,
  getGroupStats,
  sendTemplateToGroup,
  sendTextToGroup,
  sendMediaToGroup,
  previewGroupMessage,
  getGroupCampaigns,
} from '../controllers/groupController.js';
import { protectOrApiKey } from '../middleware/auth.js';

const router = express.Router();

// Protect all routes
router.use(protectOrApiKey);

// Group CRUD operations
router.route('/')
  .get(getGroups)
  .post(createGroup);

router.route('/stats')
  .get(getGroupStats);

router.route('/:id')
  .get(getGroup)
  .put(updateGroup)
  .delete(deleteGroup);

// Group contact management
router.route('/:id/contacts')
  .get(getGroupContacts)
  .post(addContactToGroup);

router.route('/:id/contacts/bulk')
  .post(bulkAddContactsToGroup)
  .delete(bulkRemoveContactsFromGroup);

router.route('/:id/contacts/:contactId')
  .delete(removeContactFromGroup);

// Group operations
router.route('/:id/update-stats')
  .post(updateGroupStats);

router.route('/:id/apply-criteria')
  .post(applyGroupCriteria);

// Contact groups
router.route('/contacts/:contactId/groups')
  .get(getContactGroups);

// Group messaging
router.route('/:id/send-template')
  .post(sendTemplateToGroup);

router.route('/:id/send-text')
  .post(sendTextToGroup);

router.route('/:id/send-media')
  .post(sendMediaToGroup);

router.route('/:id/preview-message')
  .post(previewGroupMessage);

router.route('/:id/campaigns')
  .get(getGroupCampaigns);

export default router;
