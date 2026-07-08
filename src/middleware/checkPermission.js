import TeamMember from '../models/TeamMember.js';
import Client from '../models/Client.js';
import logger from '../utils/logger.js';

/**
 * Middleware to check if user has specific permission for a client
 * @param {string} permission - Permission name (e.g., 'canSendMessages', 'canManageTeam')
 */
export const checkPermission = (permission) => {
  return async (req, res, next) => {
    try {
      const { clientId } = req.query || req.body || req.params;

      if (!clientId) {
        return res.status(400).json({
          success: false,
          message: 'clientId is required',
        });
      }

      // Check if user is the client owner
      const client = await Client.findById(clientId);
      if (!client) {
        return res.status(404).json({
          success: false,
          message: 'Client not found',
        });
      }

      // Super admin has all permissions
      if (req.user.role === 'super-admin') {
        req.userPermissions = {
          isOwner: false,
          isAdmin: true,
          permissions: {
            canSendMessages: true,
            canViewContacts: true,
            canManageTemplates: true,
            canViewAnalytics: true,
            canManageTeam: true,
            canManageSettings: true,
          },
        };
        return next();
      }

      // Client owner has all permissions
      if (client.userId.toString() === req.user._id.toString()) {
        req.userPermissions = {
          isOwner: true,
          isAdmin: true,
          permissions: {
            canSendMessages: true,
            canViewContacts: true,
            canManageTemplates: true,
            canViewAnalytics: true,
            canManageTeam: true,
            canManageSettings: true,
          },
        };
        return next();
      }

      // Check team member permissions
      const teamMember = await TeamMember.findOne({
        clientId,
        userId: req.user._id,
        status: 'accepted',
      });

      if (!teamMember) {
        return res.status(403).json({
          success: false,
          message: 'You are not a member of this team',
        });
      }

      // Check specific permission
      if (permission && !teamMember.permissions[permission]) {
        return res.status(403).json({
          success: false,
          message: `You don't have permission to perform this action (${permission})`,
        });
      }

      // Attach permissions to request
      req.userPermissions = {
        isOwner: false,
        isAdmin: teamMember.role === 'admin',
        role: teamMember.role,
        permissions: teamMember.permissions,
        teamMemberId: teamMember._id,
      };

      next();
    } catch (error) {
      logger.error(`Permission check error: ${error.message}`);
      next(error);
    }
  };
};

/**
 * Middleware to check if user is client owner or admin
 */
export const requireOwnerOrAdmin = async (req, res, next) => {
  try {
    const clientId = req.query.clientId || req.body.clientId || req.params.clientId;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Super admin always allowed
    if (req.user.role === 'super-admin') {
      return next();
    }

    // Check if owner
    if (client.userId.toString() === req.user._id.toString()) {
      return next();
    }

    // Check if admin team member
    const teamMember = await TeamMember.findOne({
      clientId,
      userId: req.user._id,
      status: 'accepted',
      role: 'admin',
    });

    if (!teamMember) {
      return res.status(403).json({
        success: false,
        message: 'Only client owner or admin can perform this action',
      });
    }

    next();
  } catch (error) {
    logger.error(`Owner/Admin check error: ${error.message}`);
    next(error);
  }
};

/**
 * Middleware to check if user has access to client (owner, admin, or team member)
 */
export const requireClientAccess = async (req, res, next) => {
  try {
    const { clientId } = req.query || req.body || req.params;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Super admin always allowed
    if (req.user.role === 'super-admin') {
      return next();
    }

    // Check if owner
    if (client.userId.toString() === req.user._id.toString()) {
      return next();
    }

    // Check if team member
    const teamMember = await TeamMember.findOne({
      clientId,
      userId: req.user._id,
      status: 'accepted',
    });

    if (!teamMember) {
      return res.status(403).json({
        success: false,
        message: 'You don\'t have access to this client',
      });
    }

    next();
  } catch (error) {
    logger.error(`Client access check error: ${error.message}`);
    next(error);
  }
};

export default {
  checkPermission,
  requireOwnerOrAdmin,
  requireClientAccess,
};
