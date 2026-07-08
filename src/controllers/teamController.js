import TeamMember from '../models/TeamMember.js';
import Client from '../models/Client.js';
import User from '../models/User.js';
import logger from '../utils/logger.js';
import crypto from 'crypto';
import axios from 'axios';

// @desc    Get all team members for a client
// @route   GET /api/v1/team?clientId=xxx
// @access  Private
export const getTeamMembers = async (req, res, next) => {
  try {
    const { clientId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    // Verify client access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    const teamMembers = await TeamMember.find({ clientId })
      .populate('userId', 'name email avatar')
      .populate('invitedBy', 'name email')
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: teamMembers.length,
      data: teamMembers,
    });
  } catch (error) {
    logger.error(`Get team members error: ${error.message}`);
    next(error);
  }
};

// @desc    Invite team member
// @route   POST /api/v1/team/invite
// @access  Private
export const inviteTeamMember = async (req, res, next) => {
  try {
    const { clientId, mobile, name, role } = req.body;

    if (!clientId || !mobile) {
      return res.status(400).json({
        success: false,
        message: 'clientId and mobile are required',
      });
    }

    // Verify client access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to invite team members for this client',
      });
    }

    // Check if member already exists
    const existingMember = await TeamMember.findOne({ clientId, mobileNumber: mobile });
    if (existingMember) {
      return res.status(400).json({
        success: false,
        message: 'Team member with this mobile number already exists',
      });
    }

    // Generate invitation token
    const invitationToken = crypto.randomBytes(32).toString('hex');

    // Create team member invitation
    const teamMember = await TeamMember.create({
      clientId,
      name,
      mobileNumber: mobile,
      role: role || 'agent',
      invitedBy: req.user._id,
      invitationToken,
    });

    // Populate fields
    await teamMember.populate('invitedBy', 'name email');

    // Send WhatsApp invitation message
    const invitationLink = `${process.env.FRONTEND_URL}/accept-invitation/${invitationToken}`;
    
    try {
      // Get decrypted WhatsApp credentials
      const whatsappCreds = client.getDecryptedWhatsAppCredentials();
      
      if (!whatsappCreds) {
        logger.warn(`WhatsApp not connected for client ${clientId}, skipping invitation message`);
      } else {
        // Send template message
        const templateResponse = await axios.post(
          `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappCreds.phoneNumberId}/messages`,
          {
            messaging_product: 'whatsapp',
            to: mobile,
            type: 'template',
            template: {
              name: 'conversai_invite_simple',
              language: {
                code: 'en'
              },
              components: [
                {
                  type: 'body',
                  parameters: [
                    {
                      type: 'text',
                      text: invitationLink
                    }
                  ]
                }
              ]
            }
          },
          {
            headers: {
              'Authorization': `Bearer ${whatsappCreds.accessToken}`,
              'Content-Type': 'application/json',
            },
          }
        );
        
        logger.info(`Team invitation sent via WhatsApp to ${mobile}, message ID: ${templateResponse.data.messages[0].id}`);
      }
    } catch (whatsappError) {
      logger.error(`Failed to send WhatsApp invitation: ${whatsappError.message}`);
      // Don't fail the invitation creation if WhatsApp message fails
    }

    res.status(201).json({
      success: true,
      message: 'Team member invited successfully',
      data: teamMember,
      invitationLink: process.env.NODE_ENV === 'development' ? invitationLink : undefined,
    });
  } catch (error) {
    logger.error(`Invite team member error: ${error.message}`);
    next(error);
  }
};

// @desc    Accept team invitation
// @route   POST /api/v1/team/accept-invitation/:token
// @access  Public
export const acceptInvitation = async (req, res, next) => {
  try {
    const { token } = req.params;
    const { name, password, mobileNumber, email } = req.body;

    if (!token) {
      return res.status(400).json({
        success: false,
        message: 'Invitation token is required',
      });
    }

    if (!name || !password || !mobileNumber || !email) {
      return res.status(400).json({
        success: false,
        message: 'Name, password, mobile number and email are required',
      });
    }

    // Find invitation
    const teamMember = await TeamMember.findOne({ invitationToken: token });

    if (!teamMember) {
      return res.status(404).json({
        success: false,
        message: 'Invalid invitation token',
      });
    }

    // Check if expired
    if (teamMember.isInvitationExpired()) {
      return res.status(400).json({
        success: false,
        message: 'Invitation has expired',
      });
    }

    await teamMember.updateOne({ email });
    // Check if already accepted
    if (teamMember.status === 'accepted') {
      return res.status(400).json({
        success: false,
        message: 'Invitation already accepted',
      });
    }

    // Check if user with this phone number already exists
    let user = await User.findOne({ mobileNumber });
    
    if (user) {
      // User exists, check if email matches
      if (user.email && user.email !== teamMember.email) {
        return res.status(400).json({
          success: false,
          message: 'Phone number is already registered with a different email',
        });
      }
    } else {
      // Create new user account for team member
      user = await User.create({
        name,
        email: teamMember.email,
        phoneNumber: mobileNumber,
        password,
        role: 'team-member',
        status: 'active',
        phoneVerified: true, // Auto-verify for invited team members
      });

      logger.info(`New user account created for team member: ${user.email}`);
    }

    // Accept invitation and link to user
    await teamMember.acceptInvitation(user._id);

    // Add user to client's teamMembers array
    const client = await Client.findById(teamMember.clientId);
    if (client) {
      await client.addTeamMember(user._id);
      logger.info(`Added user ${user._id} to client ${client._id} teamMembers array`);
    }

    // Populate the team member data
    await teamMember.populate('clientId', 'name email');
    await teamMember.populate('invitedBy', 'name email');

    logger.info(`Team invitation accepted by user ${user._id} (${user.email})`);

    res.status(200).json({
      success: true,
      message: 'Invitation accepted successfully. You can now login with your credentials.',
      data: {
        teamMember,
        user: {
          _id: user._id,
          name: user.name,
          email: user.email,
          mobileNumber: user.mobileNumber,
        },
      },
    });
  } catch (error) {
    logger.error(`Accept invitation error: ${error.message}`);
    next(error);
  }
};

// @desc    Get invitation details
// @route   GET /api/v1/team/invitation/:token
// @access  Public
export const getInvitationDetails = async (req, res, next) => {
  try {
    const { token } = req.params;

    const teamMember = await TeamMember.findOne({ invitationToken: token })
      .populate('clientId', 'name mobileNumber')
      .populate('invitedBy', 'name mobileNumber');

    if (!teamMember) {
      return res.status(404).json({
        success: false,
        message: 'Invalid invitation token',
      });
    }

    // Check if expired
    if (teamMember.isInvitationExpired()) {
      return res.status(400).json({
        success: false,
        message: 'Invitation has expired',
      });
    }

    res.status(200).json({
      success: true,
      data: {
        mobileNumber: teamMember.mobileNumber,
        name: teamMember.name,
        role: teamMember.role,
        client: teamMember.clientId,
        invitedBy: teamMember.invitedBy,
        invitedAt: teamMember.invitedAt,
        expiresAt: teamMember.invitationExpires,
      },
    });
  } catch (error) {
    logger.error(`Get invitation details error: ${error.message}`);
    next(error);
  }
};

// @desc    Update team member
// @route   PUT /api/v1/team/:id
// @access  Private
export const updateTeamMember = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { role, permissions } = req.body;

    const teamMember = await TeamMember.findById(id);

    if (!teamMember) {
      return res.status(404).json({
        success: false,
        message: 'Team member not found',
      });
    }

    // Verify client access
    const client = await Client.findById(teamMember.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this team member',
      });
    }

    // Update fields
    if (role) teamMember.role = role;
    if (permissions) teamMember.permissions = { ...teamMember.permissions, ...permissions };

    await teamMember.save();

    logger.info(`Team member updated: ${teamMember.email}`);

    res.status(200).json({
      success: true,
      message: 'Team member updated successfully',
      data: teamMember,
    });
  } catch (error) {
    logger.error(`Update team member error: ${error.message}`);
    next(error);
  }
};

// @desc    Remove team member
// @route   DELETE /api/v1/team/:id
// @access  Private
export const removeTeamMember = async (req, res, next) => {
  try {
    const { id } = req.params;

    const teamMember = await TeamMember.findById(id);

    if (!teamMember) {
      return res.status(404).json({
        success: false,
        message: 'Team member not found',
      });
    }

    // Verify client access
    const client = await Client.findById(teamMember.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to remove this team member',
      });
    }

    // Mark as removed instead of deleting
    teamMember.status = 'removed';
    await teamMember.save();

    // Remove user from client's teamMembers array
    if (teamMember.userId && client) {
      await client.removeTeamMember(teamMember.userId);
      logger.info(`Removed user ${teamMember.userId} from client ${client._id} teamMembers array`);
    }

    logger.info(`Team member removed: ${teamMember.phoneNumber}`);

    res.status(200).json({
      success: true,
      message: 'Team member removed successfully',
    });
  } catch (error) {
    logger.error(`Remove team member error: ${error.message}`);
    next(error);
  }
};

// @desc    Resend invitation
// @route   POST /api/v1/team/:id/resend-invitation
// @access  Private
export const resendInvitation = async (req, res, next) => {
  try {
    const { id } = req.params;

    const teamMember = await TeamMember.findById(id);

    if (!teamMember) {
      return res.status(404).json({
        success: false,
        message: 'Team member not found',
      });
    }

    // Verify client access
    const client = await Client.findById(teamMember.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized',
      });
    }

    if (teamMember.status === 'accepted') {
      return res.status(400).json({
        success: false,
        message: 'Invitation already accepted',
      });
    }

    // Generate new token and extend expiration
    teamMember.invitationToken = crypto.randomBytes(32).toString('hex');
    teamMember.invitationExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await teamMember.save();

    // TODO: Send invitation email
    const invitationLink = `${process.env.FRONTEND_URL}/accept-invitation/${teamMember.invitationToken}`;
    logger.info(`Invitation resent to ${teamMember.email}`);

    res.status(200).json({
      success: true,
      message: 'Invitation resent successfully',
      invitationLink: process.env.NODE_ENV === 'development' ? invitationLink : undefined,
    });
  } catch (error) {
    logger.error(`Resend invitation error: ${error.message}`);
    next(error);
  }
};

// @desc    Get team statistics
// @route   GET /api/v1/team/stats?clientId=xxx
// @access  Private
export const getTeamStats = async (req, res, next) => {
  try {
    const { clientId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    // Verify client access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized',
      });
    }

    // Get statistics
    const totalMembers = await TeamMember.countDocuments({ clientId });
    const activeMembers = await TeamMember.countDocuments({ clientId, status: 'accepted' });
    const pendingInvitations = await TeamMember.countDocuments({ clientId, status: 'pending' });
    
    const roleBreakdown = await TeamMember.aggregate([
      { $match: { clientId: client._id, status: 'accepted' } },
      { $group: { _id: '$role', count: { $sum: 1 } } },
    ]);

    res.status(200).json({
      success: true,
      data: {
        totalMembers,
        activeMembers,
        pendingInvitations,
        roleBreakdown: roleBreakdown.reduce((acc, item) => {
          acc[item._id] = item.count;
          return acc;
        }, {}),
      },
    });
  } catch (error) {
    logger.error(`Get team stats error: ${error.message}`);
    next(error);
  }
};

// @desc    Bulk invite team members
// @route   POST /api/v1/team/bulk-invite
// @access  Private
export const bulkInviteTeamMembers = async (req, res, next) => {
  try {
    const { clientId, members } = req.body;

    if (!clientId || !members || !Array.isArray(members)) {
      return res.status(400).json({
        success: false,
        message: 'clientId and members array are required',
      });
    }

    // Verify client access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized',
      });
    }

    const results = {
      success: [],
      failed: [],
    };

    for (const member of members) {
      try {
        const { email, name, role } = member;

        if (!email) {
          results.failed.push({ email, reason: 'Email is required' });
          continue;
        }

        // Check if already exists
        const existing = await TeamMember.findOne({ clientId, email });
        if (existing) {
          results.failed.push({ email, reason: 'Already exists' });
          continue;
        }

        // Create invitation
        const invitationToken = crypto.randomBytes(32).toString('hex');
        const teamMember = await TeamMember.create({
          clientId,
          email,
          name,
          role: role || 'agent',
          invitedBy: req.user._id,
          invitationToken,
        });

        results.success.push({
          email,
          id: teamMember._id,
          invitationToken,
        });
      } catch (error) {
        results.failed.push({ email: member.email, reason: error.message });
      }
    }

    res.status(201).json({
      success: true,
      message: `Invited ${results.success.length} members, ${results.failed.length} failed`,
      data: results,
    });
  } catch (error) {
    logger.error(`Bulk invite error: ${error.message}`);
    next(error);
  }
};

// @desc    Update team member permissions
// @route   PUT /api/v1/team/:id/permissions
// @access  Private
export const updateTeamMemberPermissions = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { permissions } = req.body;

    if (!permissions) {
      return res.status(400).json({
        success: false,
        message: 'Permissions object is required',
      });
    }

    const teamMember = await TeamMember.findById(id);
    if (!teamMember) {
      return res.status(404).json({
        success: false,
        message: 'Team member not found',
      });
    }

    // Verify client access
    const client = await Client.findById(teamMember.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized',
      });
    }

    // Update permissions
    teamMember.permissions = { ...teamMember.permissions, ...permissions };
    await teamMember.save();

    logger.info(`Permissions updated for team member: ${teamMember.email}`);

    res.status(200).json({
      success: true,
      message: 'Permissions updated successfully',
      data: teamMember,
    });
  } catch (error) {
    logger.error(`Update permissions error: ${error.message}`);
    next(error);
  }
};

// @desc    Get team member by ID
// @route   GET /api/v1/team/:id
// @access  Private
export const getTeamMember = async (req, res, next) => {
  try {
    const { id } = req.params;

    const teamMember = await TeamMember.findById(id)
      .populate('userId', 'name email avatar')
      .populate('invitedBy', 'name email')
      .populate('clientId', 'name email');

    if (!teamMember) {
      return res.status(404).json({
        success: false,
        message: 'Team member not found',
      });
    }

    // Verify client access
    const client = await Client.findById(teamMember.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      // Check if requesting user is the team member themselves
      if (!teamMember.userId || teamMember.userId._id.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized',
        });
      }
    }

    res.status(200).json({
      success: true,
      data: teamMember,
    });
  } catch (error) {
    logger.error(`Get team member error: ${error.message}`);
    next(error);
  }
};

// @desc    Get current user's team memberships
// @route   GET /api/v1/team/my-memberships
// @access  Private
export const getMyMemberships = async (req, res, next) => {
  try {
    const teamMemberships = await TeamMember.find({
      userId: req.user._id,
      status: 'accepted',
    })
      .populate('clientId', 'name email phone status')
      .populate('invitedBy', 'name email')
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: teamMemberships.length,
      data: teamMemberships,
    });
  } catch (error) {
    logger.error(`Get my memberships error: ${error.message}`);
    next(error);
  }
};

export default {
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
};
