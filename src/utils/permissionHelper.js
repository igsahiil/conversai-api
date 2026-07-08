import TeamMember from '../models/TeamMember.js';
import Client from '../models/Client.js';

/**
 * Get user's permissions for a specific client
 * @param {string} userId - User ID
 * @param {string} clientId - Client ID
 * @returns {Object} Permission object
 */
export const getUserPermissions = async (userId, clientId) => {
  try {
    const client = await Client.findById(clientId);
    if (!client) {
      return null;
    }

    // Check if user is the client owner
    if (client.userId.toString() === userId.toString()) {
      return {
        isOwner: true,
        isAdmin: true,
        role: 'owner',
        permissions: {
          canSendMessages: true,
          canViewContacts: true,
          canManageTemplates: true,
          canViewAnalytics: true,
          canManageTeam: true,
          canManageSettings: true,
        },
      };
    }

    // Check team member
    const teamMember = await TeamMember.findOne({
      clientId,
      userId,
      status: 'accepted',
    });

    if (!teamMember) {
      return null;
    }

    return {
      isOwner: false,
      isAdmin: teamMember.role === 'admin',
      role: teamMember.role,
      permissions: teamMember.permissions,
      teamMemberId: teamMember._id,
    };
  } catch (error) {
    console.error('Get user permissions error:', error);
    return null;
  }
};

/**
 * Check if user has specific permission
 * @param {string} userId - User ID
 * @param {string} clientId - Client ID
 * @param {string} permission - Permission name
 * @returns {boolean}
 */
export const hasPermission = async (userId, clientId, permission) => {
  const userPermissions = await getUserPermissions(userId, clientId);
  
  if (!userPermissions) {
    return false;
  }

  return userPermissions.permissions[permission] === true;
};

/**
 * Check if user is owner or admin
 * @param {string} userId - User ID
 * @param {string} clientId - Client ID
 * @returns {boolean}
 */
export const isOwnerOrAdmin = async (userId, clientId) => {
  const userPermissions = await getUserPermissions(userId, clientId);
  
  if (!userPermissions) {
    return false;
  }

  return userPermissions.isOwner || userPermissions.isAdmin;
};

/**
 * Get all clients accessible by user (owned + team member)
 * @param {string} userId - User ID
 * @returns {Array} Array of client IDs
 */
export const getUserAccessibleClients = async (userId) => {
  try {
    // Get owned clients
    const ownedClients = await Client.find({ userId }).select('_id');
    
    // Get team member clients
    const teamMemberships = await TeamMember.find({
      userId,
      status: 'accepted',
    }).select('clientId');

    const clientIds = [
      ...ownedClients.map(c => c._id),
      ...teamMemberships.map(tm => tm.clientId),
    ];

    return [...new Set(clientIds.map(id => id.toString()))];
  } catch (error) {
    console.error('Get accessible clients error:', error);
    return [];
  }
};

/**
 * Role hierarchy for permission inheritance
 */
export const ROLE_HIERARCHY = {
  owner: 4,
  admin: 3,
  agent: 2,
  viewer: 1,
};

/**
 * Check if role has higher or equal priority
 * @param {string} role1 - First role
 * @param {string} role2 - Second role
 * @returns {boolean}
 */
export const hasHigherRole = (role1, role2) => {
  return ROLE_HIERARCHY[role1] >= ROLE_HIERARCHY[role2];
};

/**
 * Default permissions by role
 */
export const DEFAULT_PERMISSIONS = {
  admin: {
    canSendMessages: true,
    canViewContacts: true,
    canManageTemplates: true,
    canViewAnalytics: true,
    canManageTeam: true,
    canManageSettings: true,
  },
  agent: {
    canSendMessages: true,
    canViewContacts: true,
    canManageTemplates: false,
    canViewAnalytics: true,
    canManageTeam: false,
    canManageSettings: false,
  },
  viewer: {
    canSendMessages: false,
    canViewContacts: true,
    canManageTemplates: false,
    canViewAnalytics: true,
    canManageTeam: false,
    canManageSettings: false,
  },
};

/**
 * Get default permissions for a role
 * @param {string} role - Role name
 * @returns {Object} Permissions object
 */
export const getDefaultPermissions = (role) => {
  return DEFAULT_PERMISSIONS[role] || DEFAULT_PERMISSIONS.viewer;
};

export default {
  getUserPermissions,
  hasPermission,
  isOwnerOrAdmin,
  getUserAccessibleClients,
  hasHigherRole,
  getDefaultPermissions,
  ROLE_HIERARCHY,
  DEFAULT_PERMISSIONS,
};
