import express from 'express';
import {
  getTeamMembers,
  inviteTeamMember,
  acceptInvitation,
  getInvitationDetails,
  updateTeamMember,
  removeTeamMember,
  resendInvitation,
  getTeamStats,
  bulkInviteTeamMembers,
  updateTeamMemberPermissions,
  getTeamMember,
  getMyMemberships,
} from '../controllers/teamController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';
import { requireOwnerOrAdmin } from '../middleware/checkPermission.js';
import { checkTeamMemberLimit } from '../middleware/checkPlanLimits.js';

const router = express.Router();

// Public routes (no authentication)
router.get('/invitation/:token', getInvitationDetails);
router.post('/accept-invitation/:token', acceptInvitation);

// Protected routes
router.use(protectOrApiKey);

// Get current user's team memberships
router.get('/my-memberships', validate, getMyMemberships);

// Get team statistics
router.get('/stats', validate, getTeamStats);

// Get all team members
router.get('/', validate, getTeamMembers);

// Invite team member (owner/admin only)
router.post('/invite', validate, requireOwnerOrAdmin, checkTeamMemberLimit, inviteTeamMember);

// Bulk invite team members (owner/admin only)
router.post('/bulk-invite', validate, requireOwnerOrAdmin, checkTeamMemberLimit, bulkInviteTeamMembers);

// Get single team member
router.get('/:id', validate, getTeamMember);

// Update team member role (owner/admin only)
router.put('/:id', validate, requireOwnerOrAdmin, updateTeamMember);

// Update team member permissions (owner/admin only)
router.put('/:id/permissions', validate, requireOwnerOrAdmin, updateTeamMemberPermissions);

// Remove team member (owner/admin only)
router.delete('/:id', validate, requireOwnerOrAdmin, removeTeamMember);

// Resend invitation (owner/admin only)
router.post('/:id/resend-invitation', validate, requireOwnerOrAdmin, resendInvitation);

export default router;
