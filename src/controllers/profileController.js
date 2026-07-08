import User from '../models/User.js';
import Client from '../models/Client.js';
import TeamMember from '../models/TeamMember.js';
import UserSession from '../models/UserSession.js';
import LoginEvent from '../models/LoginEvent.js';
import logger from '../utils/logger.js';
import crypto from 'crypto';
import qrcode from 'qrcode';
import { generateSecret, generateURI, verify as verifyOtp } from 'otplib';
import encryptionService from '../utils/encryption.js';
import { hashToken } from '../utils/securityAudit.js';
import { isSupportedCurrency, normalizeCurrencyCode } from '../services/currencyService.js';


const decryptTotpSecret = (secret) => {
  if (!secret) return null;
  if (!String(secret).startsWith('U2FsdGVkX1')) return secret;
  return encryptionService.decrypt(secret);
};

const generateBackupCodes = () =>
  Array.from({ length: 8 }, () =>
    crypto.randomBytes(4).toString('hex').toUpperCase().match(/.{1,4}/g).join('-')
  );

const summarizeSecurity = (user, sessions = [], events = []) => {
  const backupCodes = user.security?.backupCodes || [];
  const backupCodesRemaining = backupCodes.filter((code) => !code.usedAt).length;
  const checks = [
    Boolean(user.password),
    Boolean(user.googleId),
    Boolean(user.security?.totpEnabled),
    backupCodesRemaining > 0,
    sessions.some((session) => !session.revokedAt),
  ];
  const score = Math.round((checks.filter(Boolean).length / checks.length) * 100);

  return {
    score,
    googleConnected: Boolean(user.googleId),
    passwordEnabled: Boolean(user.password),
    totpEnabled: Boolean(user.security?.totpEnabled),
    requireGoogleSignIn: Boolean(user.security?.requireGoogleSignIn),
    backupCodesRemaining,
    activeSessions: sessions.filter((session) => !session.revokedAt).length,
    recentLogin: events[0] || null,
  };
};

// @desc    Get current user profile
// @route   GET /api/v1/profile
// @access  Private
export const getProfile = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select('-password -refreshToken -resetPasswordToken');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Get user's clients
    const clients = await Client.find({ userId: user._id });

    // Get user's team memberships
    const teamMemberships = await TeamMember.find({
      userId: user._id,
      status: 'accepted',
    }).populate('clientId', 'name email');

    res.status(200).json({
      success: true,
      data: {
        user,
        clients: clients.map(client => ({
          _id: client._id,
          name: client.name,
          email: client.email,
          plan: client.plan,
          status: client.status,
          isWhatsAppConnected: client.isWhatsAppConnected(),
        })),
        teamMemberships: teamMemberships.map(tm => ({
          _id: tm._id,
          client: tm.clientId,
          role: tm.role,
          permissions: tm.permissions,
          joinedAt: tm.acceptedAt,
        })),
      },
    });
  } catch (error) {
    logger.error(`Get profile error: ${error.message}`);
    next(error);
  }
};

// @desc    Update user profile
// @route   PUT /api/v1/profile
// @access  Private
export const updateProfile = async (req, res, next) => {
  try {
    const { name, email, phoneNumber, avatar, bio, timezone, language } = req.body;

    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Check if email is being changed and if it's already taken
    if (email && email !== user.email) {
      const emailExists = await User.findOne({ email, _id: { $ne: user._id } });
      if (emailExists) {
        return res.status(400).json({
          success: false,
          message: 'Email already in use',
        });
      }
      user.email = email;
    }

    // Update fields
    if (name) user.name = name;
    if (phoneNumber) user.phoneNumber = phoneNumber;
    if (avatar) user.avatar = avatar;
    if (bio !== undefined) user.bio = bio;
    if (timezone) user.timezone = timezone;
    if (language) user.language = language;

    await user.save();

    // Remove sensitive fields
    const userResponse = user.toObject();
    delete userResponse.password;
    delete userResponse.refreshToken;
    delete userResponse.resetPasswordToken;

    logger.info(`User profile updated: ${user._id}`);

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      data: userResponse,
    });
  } catch (error) {
    logger.error(`Update profile error: ${error.message}`);
    next(error);
  }
};

// @desc    Change password
// @route   PUT /api/v1/profile/change-password
// @access  Private
export const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password and new password are required',
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 6 characters',
      });
    }

    const user = await User.findById(req.user._id).select('+password');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Check current password
    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Current password is incorrect',
      });
    }

    // Update password
    user.password = newPassword;
    await user.save();

    logger.info(`Password changed for user: ${user._id}`);

    res.status(200).json({
      success: true,
      message: 'Password changed successfully',
    });
  } catch (error) {
    logger.error(`Change password error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete user account
// @route   DELETE /api/v1/profile
// @access  Private
export const deleteAccount = async (req, res, next) => {
  try {
    const { password, confirmation } = req.body;

    if (!password || confirmation !== 'DELETE') {
      return res.status(400).json({
        success: false,
        message: 'Password and confirmation (type "DELETE") are required',
      });
    }

    const user = await User.findById(req.user._id).select('+password');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Verify password
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Incorrect password',
      });
    }

    // Check if user owns any clients
    const ownedClients = await Client.find({ userId: user._id });
    if (ownedClients.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete account while owning clients. Please delete or transfer your clients first.',
        ownedClients: ownedClients.map(c => ({ id: c._id, name: c.name })),
      });
    }

    // Remove from team memberships
    await TeamMember.deleteMany({ userId: user._id });

    // Delete user
    await user.deleteOne();

    logger.info(`User account deleted: ${user._id}`);

    res.status(200).json({
      success: true,
      message: 'Account deleted successfully',
    });
  } catch (error) {
    logger.error(`Delete account error: ${error.message}`);
    next(error);
  }
};

// @desc    Get user statistics
// @route   GET /api/v1/profile/stats
// @access  Private
export const getUserStats = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Get owned clients count
    const clientsCount = await Client.countDocuments({ userId: user._id });

    // Get team memberships count
    const teamMembershipsCount = await TeamMember.countDocuments({
      userId: user._id,
      status: 'accepted',
    });

    // Get total messages sent across all owned clients
    const clients = await Client.find({ userId: user._id });
    const totalMessagesSent = clients.reduce((sum, client) => sum + (client.currentUsage || 0), 0);

    // Get total contacts across all owned clients
    const Contact = (await import('../models/Contact.js')).default;
    const totalContacts = await Contact.countDocuments({
      clientId: { $in: clients.map(c => c._id) },
    });

    // Get total conversations across all owned clients
    const Conversation = (await import('../models/Conversation.js')).default;
    const totalConversations = await Conversation.countDocuments({
      clientId: { $in: clients.map(c => c._id) },
    });

    // Get account age
    const accountAge = Math.floor((Date.now() - user.createdAt.getTime()) / (1000 * 60 * 60 * 24));

    res.status(200).json({
      success: true,
      data: {
        accountAge: `${accountAge} days`,
        clientsOwned: clientsCount,
        teamMemberships: teamMembershipsCount,
        totalMessagesSent,
        totalContacts,
        totalConversations,
        accountStatus: user.status,
        emailVerified: user.emailVerified,
        phoneVerified: user.phoneVerified,
        lastLogin: user.lastLogin,
        memberSince: user.createdAt,
      },
    });
  } catch (error) {
    logger.error(`Get user stats error: ${error.message}`);
    next(error);
  }
};

// @desc    Update user preferences
// @route   PUT /api/v1/profile/preferences
// @access  Private
export const updatePreferences = async (req, res, next) => {
  try {
    const {
      emailNotifications,
      pushNotifications,
      smsNotifications,
      marketingEmails,
      theme,
      language,
      timezone,
      displayCurrency,
    } = req.body;

    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Initialize preferences if not exists
    if (!user.preferences) {
      user.preferences = {};
    }

    // Update notification preferences
    if (emailNotifications !== undefined) {
      user.preferences.emailNotifications = emailNotifications;
    }
    if (pushNotifications !== undefined) {
      user.preferences.pushNotifications = pushNotifications;
    }
    if (smsNotifications !== undefined) {
      user.preferences.smsNotifications = smsNotifications;
    }
    if (marketingEmails !== undefined) {
      user.preferences.marketingEmails = marketingEmails;
    }

    // Update display preferences
    if (theme) user.preferences.theme = theme;
    if (displayCurrency) {
      const normalizedCurrency = normalizeCurrencyCode(displayCurrency);
      if (!(await isSupportedCurrency(normalizedCurrency))) {
        return res.status(400).json({
          success: false,
          message: 'Selected display currency is not supported',
        });
      }
      user.preferences.displayCurrency = normalizedCurrency;
    }
    if (language) user.language = language;
    if (timezone) user.timezone = timezone;

    await user.save();

    logger.info(`User preferences updated: ${user._id}`);

    res.status(200).json({
      success: true,
      message: 'Preferences updated successfully',
      data: {
        preferences: user.preferences,
        language: user.language,
        timezone: user.timezone,
      },
    });
  } catch (error) {
    logger.error(`Update preferences error: ${error.message}`);
    next(error);
  }
};

// @desc    Update profile security settings
// @route   PUT /api/v1/profile/security
// @access  Private
export const updateSecuritySettings = async (req, res, next) => {
  try {
    const { requireGoogleSignIn } = req.body;
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    if (requireGoogleSignIn && !user.googleId) {
      return res.status(400).json({
        success: false,
        message: 'Connect a Google account before requiring Google sign-in',
      });
    }

    user.security = {
      ...(user.security || {}),
      requireGoogleSignIn: Boolean(requireGoogleSignIn),
      allowedProviders: requireGoogleSignIn ? ['google'] : ['password', ...(user.googleId ? ['google'] : [])],
      updatedAt: new Date(),
    };

    await user.save();

    res.status(200).json({
      success: true,
      message: 'Security settings updated successfully',
      data: {
        security: user.security,
      },
    });
  } catch (error) {
    logger.error(`Update security settings error: ${error.message}`);
    next(error);
  }
};

export const getSecuritySummary = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select('+password');
    const [sessions, events] = await Promise.all([
      UserSession.find({ userId: req.user._id }).sort({ lastActiveAt: -1 }).limit(10),
      LoginEvent.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(10),
    ]);

    res.status(200).json({
      success: true,
      data: summarizeSecurity(user, sessions, events),
    });
  } catch (error) {
    logger.error(`Get security summary error: ${error.message}`);
    next(error);
  }
};

export const setupTotp = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const secret = generateSecret();
    const otpauthUrl = generateURI({
      strategy: 'totp',
      issuer: 'ConversAI',
      label: user.email || user.phoneNumber,
      secret,
    });
    const qrCode = await qrcode.toDataURL(otpauthUrl);

    user.security = {
      ...(user.security || {}),
      totpSecret: secret,
      totpEnabled: false,
      updatedAt: new Date(),
    };
    await user.save();

    res.status(200).json({
      success: true,
      data: {
        secret,
        otpauthUrl,
        qrCode,
      },
    });
  } catch (error) {
    logger.error(`Setup TOTP error: ${error.message}`);
    next(error);
  }
};

export const verifyTotp = async (req, res, next) => {
  try {
    const { code } = req.body;
    const user = await User.findById(req.user._id).select('+security.totpSecret');
    if (!user?.security?.totpSecret) {
      return res.status(400).json({ success: false, message: 'Start authenticator setup first' });
    }

    const secret = decryptTotpSecret(user.security.totpSecret);
    const verification = await verifyOtp({
      strategy: 'totp',
      token: String(code || '').replace(/\s/g, ''),
      secret,
    });
    const isValid = Boolean(verification?.valid);
    if (!isValid) {
      return res.status(400).json({ success: false, message: 'Invalid authenticator code' });
    }

    const backupCodes = generateBackupCodes();
    user.security = {
      ...(user.security || {}),
      totpEnabled: true,
      backupCodes: backupCodes.map((backupCode) => ({
        codeHash: hashToken(backupCode),
        createdAt: new Date(),
      })),
      updatedAt: new Date(),
    };
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Authenticator app enabled',
      data: {
        backupCodes,
        backupCodesRemaining: backupCodes.length,
      },
    });
  } catch (error) {
    logger.error(`Verify TOTP error: ${error.message}`);
    next(error);
  }
};

export const disableTotp = async (req, res, next) => {
  try {
    const { code, password } = req.body;
    const user = await User.findById(req.user._id).select('+password +security.totpSecret');

    let verified = false;
    if (password) verified = await user.comparePassword(password);
    if (!verified && code && user.security?.totpSecret) {
      const verification = await verifyOtp({
        strategy: 'totp',
        token: String(code).replace(/\s/g, ''),
        secret: decryptTotpSecret(user.security.totpSecret),
      });
      verified = Boolean(verification?.valid);
    }

    if (!verified) {
      return res.status(401).json({ success: false, message: 'Password or authenticator code is required' });
    }

    user.security = {
      ...(user.security || {}),
      totpEnabled: false,
      totpSecret: null,
      backupCodes: [],
      updatedAt: new Date(),
    };
    await user.save();

    res.status(200).json({ success: true, message: 'Authenticator app disabled' });
  } catch (error) {
    logger.error(`Disable TOTP error: ${error.message}`);
    next(error);
  }
};

export const regenerateBackupCodes = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user.security?.totpEnabled) {
      return res.status(400).json({ success: false, message: 'Enable authenticator app before generating backup codes' });
    }

    const backupCodes = generateBackupCodes();
    user.security.backupCodes = backupCodes.map((backupCode) => ({
      codeHash: hashToken(backupCode),
      createdAt: new Date(),
    }));
    user.security.updatedAt = new Date();
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Backup codes regenerated',
      data: { backupCodes, backupCodesRemaining: backupCodes.length },
    });
  } catch (error) {
    logger.error(`Regenerate backup codes error: ${error.message}`);
    next(error);
  }
};

export const listSessions = async (req, res, next) => {
  try {
    const currentHash = req.headers['x-refresh-token']
      ? hashToken(req.headers['x-refresh-token'])
      : null;
    const sessions = await UserSession.find({ userId: req.user._id }).sort({ lastActiveAt: -1 }).limit(50);

    res.status(200).json({
      success: true,
      data: sessions.map((session) => ({
        _id: session._id,
        deviceLabel: session.deviceLabel,
        ipAddress: session.ipAddress,
        userAgent: session.userAgent,
        provider: session.provider,
        lastActiveAt: session.lastActiveAt,
        createdAt: session.createdAt,
        revokedAt: session.revokedAt,
        isCurrent: currentHash && session.refreshTokenHash === currentHash,
      })),
    });
  } catch (error) {
    logger.error(`List sessions error: ${error.message}`);
    next(error);
  }
};

export const revokeSession = async (req, res, next) => {
  try {
    await UserSession.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { revokedAt: new Date() }
    );
    res.status(200).json({ success: true, message: 'Session revoked' });
  } catch (error) {
    logger.error(`Revoke session error: ${error.message}`);
    next(error);
  }
};

export const revokeOtherSessions = async (req, res, next) => {
  try {
    const refreshToken = req.body.refreshToken;
    const currentHash = refreshToken ? hashToken(refreshToken) : null;
    const query = { userId: req.user._id, revokedAt: { $exists: false } };
    if (currentHash) query.refreshTokenHash = { $ne: currentHash };
    await UserSession.updateMany(query, { revokedAt: new Date() });
    res.status(200).json({ success: true, message: 'Other sessions revoked' });
  } catch (error) {
    logger.error(`Revoke other sessions error: ${error.message}`);
    next(error);
  }
};

export const listLoginHistory = async (req, res, next) => {
  try {
    const events = await LoginEvent.find({
      $or: [{ userId: req.user._id }, { identifier: req.user.phoneNumber }, { identifier: req.user.email }],
    }).sort({ createdAt: -1 }).limit(50);

    res.status(200).json({ success: true, data: events });
  } catch (error) {
    logger.error(`List login history error: ${error.message}`);
    next(error);
  }
};

// @desc    Upload profile avatar
// @route   POST /api/v1/profile/avatar
// @access  Private
export const uploadAvatar = async (req, res, next) => {
  try {
    const { avatarUrl } = req.body;

    const uploadedUrl = req.file
      ? `${process.env.BASE_URL || `${req.protocol}://${req.get('host')}`}/uploads/avatars/${req.file.filename}`
      : null;
    const nextAvatarUrl = uploadedUrl || avatarUrl;

    if (!nextAvatarUrl) {
      return res.status(400).json({
        success: false,
        message: 'Avatar image or URL is required',
      });
    }

    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    user.avatar = nextAvatarUrl;
    await user.save();

    logger.info(`Avatar updated for user: ${user._id}`);

    res.status(200).json({
      success: true,
      message: 'Avatar updated successfully',
      data: {
        avatar: user.avatar,
      },
    });
  } catch (error) {
    logger.error(`Upload avatar error: ${error.message}`);
    next(error);
  }
};
