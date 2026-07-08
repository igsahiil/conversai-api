import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import axios from 'axios';
import User from '../models/User.js';
import Client from '../models/Client.js';
import Plan from '../models/Plan.js';
import Subscription from '../models/Subscription.js';
import Settings from '../models/Settings.js';
import TeamMember from '../models/TeamMember.js';
import UserSession from '../models/UserSession.js';
import logger from '../utils/logger.js';
import encryptionService from '../utils/encryption.js';
import { verify as verifyOtp } from 'otplib';
import {
  getPlanAmount,
  getPlanCurrency,
  verifyConfiguredRazorpayPayment as verifyRazorpayPayment,
} from '../utils/razorpay.js';
import {
  createUserSession,
  hashToken,
  writeLoginEvent,
} from '../utils/securityAudit.js';


// Generate JWT Token
const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE || '7d',
  });
};

// Generate Refresh Token
const generateRefreshToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_REFRESH_SECRET, {
    expiresIn: process.env.JWT_REFRESH_EXPIRE || '30d',
  });
};

const generateChallengeToken = (id) =>
  jwt.sign({ id, purpose: 'two_factor' }, process.env.JWT_SECRET, {
    expiresIn: '10m',
  });

const getGoogleRedirectUri = () =>
  process.env.GOOGLE_REDIRECT_URI ||
  `${process.env.FRONTEND_URL || 'http://localhost:4000'}/auth/google/callback`;

const encodeGoogleState = (state) =>
  Buffer.from(JSON.stringify(state)).toString('base64url');

const decodeGoogleState = (state) => {
  try {
    return JSON.parse(Buffer.from(state || '', 'base64url').toString('utf8'));
  } catch {
    return {};
  }
};

const getPublicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  phoneNumber: user.phoneNumber,
  avatar: user.avatar,
  role: user.role,
  onboardingCompleted: user.onboardingCompleted,
  onboardingStep: user.onboardingStep,
  googleAccount: user.googleAccount,
  authProvider: user.authProvider,
  security: user.security
    ? {
        requireGoogleSignIn: Boolean(user.security.requireGoogleSignIn),
        allowedProviders: user.security.allowedProviders || [],
        totpEnabled: Boolean(user.security.totpEnabled),
        backupCodesRemaining: (user.security.backupCodes || []).filter((code) => !code.usedAt).length,
        updatedAt: user.security.updatedAt,
      }
    : undefined,
  subscriptionId: user.subscriptionId,
  planId: user.planId,
});

const buildAuthResponse = async (user, client = null, req = null, provider = 'password') => {
  const token = generateToken(user._id);
  const refreshTokenValue = generateRefreshToken(user._id);

  user.lastLogin = Date.now();
  user.refreshToken = refreshTokenValue;
  await user.save();

  if (req) {
    await createUserSession({
      req,
      userId: user._id,
      refreshToken: refreshTokenValue,
      provider,
    });
    await writeLoginEvent({
      req,
      userId: user._id,
      identifier: user.phoneNumber || user.email,
      provider,
      status: 'success',
    });
  }

  let subscription = null;
  if (user.subscriptionId) {
    subscription = await Subscription.findById(user.subscriptionId)
      .populate('planId', 'name displayName features');
  }

  return {
    access_token: token,
    refresh_token: refreshTokenValue,
    user: getPublicUser(user),
    client,
    subscription: subscription ? {
      id: subscription._id,
      status: subscription.status,
      plan: subscription.planId,
      currentPeriodEnd: subscription.currentPeriodEnd,
      trialEnd: subscription.trialEnd,
      usage: subscription.usage,
    } : null,
  };
};

const getPeriodEnd = (billingCycle, fromDate = new Date()) => {
  const periodEnd = new Date(fromDate);

  if (billingCycle === 'yearly') {
    periodEnd.setFullYear(periodEnd.getFullYear() + 1);
  } else {
    periodEnd.setMonth(periodEnd.getMonth() + 1);
  }

  return periodEnd;
};

const hasWhatsAppConfig = (config = {}) => Boolean(
  config.isConnected ||
    (config.businessAccountId && config.phoneNumberId && config.accessToken)
);

const syncLegacyUserWhatsAppConfig = async (user, client) => {
  if (!user || !client || client.whatsappConfig?.isConnected) {
    return client;
  }

  const userWithLegacyConfig = await User.findById(user._id).lean();
  const legacyWhatsappConfig =
    userWithLegacyConfig?.whatsappConfig ||
    userWithLegacyConfig?.onboardingData?.whatsappConfig ||
    {};

  if (!hasWhatsAppConfig(legacyWhatsappConfig)) {
    return client;
  }

  client.whatsappConfig = {
    businessAccountId: legacyWhatsappConfig.businessAccountId,
    phoneNumberId: legacyWhatsappConfig.phoneNumberId,
    accessToken: legacyWhatsappConfig.accessToken,
    webhookVerifyToken: legacyWhatsappConfig.webhookVerifyToken || null,
    apiVersion: legacyWhatsappConfig.apiVersion || 'v18.0',
    isConnected: true,
    connectedAt: legacyWhatsappConfig.connectedAt || new Date(),
  };
  await client.save();

  user.onboardingCompleted = true;
  user.onboardingStep = Math.max(user.onboardingStep || 0, 6);
  await user.save();

  return client;
};

const decryptTotpSecret = (secret) => {
  if (!secret) return null;
  if (!String(secret).startsWith('U2FsdGVkX1')) return secret;
  return encryptionService.decrypt(secret);
};

const consumeBackupCode = async (user, code) => {
  const codeHash = hashToken(String(code || '').trim().toUpperCase());
  const match = user.security?.backupCodes?.find(
    (backupCode) => backupCode.codeHash === codeHash && !backupCode.usedAt
  );
  if (!match) return false;
  match.usedAt = new Date();
  user.markModified('security.backupCodes');
  return true;
};

const fetchGoogleProfile = async (code) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    throw new Error('Google OAuth is not configured');
  }

  const tokenResponse = await axios.post(
    'https://oauth2.googleapis.com/token',
    new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: getGoogleRedirectUri(),
      grant_type: 'authorization_code',
    }).toString(),
    {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    }
  );

  const profileResponse = await axios.get(
    'https://www.googleapis.com/oauth2/v3/userinfo',
    {
      headers: {
        Authorization: `Bearer ${tokenResponse.data.access_token}`,
      },
    }
  );

  return profileResponse.data;
};

const createGoogleUserWorkspace = async ({ googleProfile, planId, billingCycle }) => {
  const plan = await Plan.findOne({ _id: planId, isActive: true });

  if (!plan) {
    throw new Error('Plan not found');
  }

  const subscriptionAmount = getPlanAmount(plan, billingCycle);
  if (subscriptionAmount > 0) {
    throw new Error('Paid plans require online payment before account creation');
  }

  const name = googleProfile.name || googleProfile.email?.split('@')[0] || 'Google user';
  const phoneNumber = `google:${googleProfile.sub}`;

  const user = await User.create({
    name,
    email: googleProfile.email,
    phoneNumber,
    password: crypto.randomBytes(24).toString('hex'),
    planId: plan._id,
    googleId: googleProfile.sub,
    authProvider: 'google',
    googleAccount: {
      email: googleProfile.email,
      name,
      picture: googleProfile.picture,
      connectedAt: new Date(),
    },
  });

  const client = await Client.create({
    userId: user._id,
    name,
    email: googleProfile.email || `${phoneNumber.replace(/[^a-zA-Z0-9]/g, '')}@temp.com`,
    phone: phoneNumber,
    status: 'active',
    plan: plan.name,
    usageLimit: plan.features.messagesPerMonth === -1
      ? 999999999
      : plan.features.messagesPerMonth,
  });

  const now = new Date();
  const periodEnd = getPeriodEnd(billingCycle, now);
  const trialDays = plan.trialDays || 0;
  const trialStart = trialDays > 0 ? now : null;
  const trialEnd = trialDays > 0
    ? new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000)
    : null;

  const subscription = await Subscription.create({
    clientId: client._id,
    userId: user._id,
    planId: plan._id,
    status: trialDays > 0 ? 'trial' : 'active',
    billingCycle,
    currentPeriodStart: now,
    currentPeriodEnd: periodEnd,
    trialStart,
    trialEnd,
    billing: {
      amount: subscriptionAmount,
      currency: getPlanCurrency(plan),
      nextBillingDate: trialEnd || periodEnd,
      lastBillingDate: null,
      paymentMethod: 'manual',
      paymentStatus: 'paid',
    },
    paymentHistory: [],
  });

  user.subscriptionId = subscription._id;
  user.planId = plan._id;
  await user.save();

  try {
    await Settings.initializeFromEnv(user._id);
  } catch (error) {
    logger.error(`Failed to initialize settings for Google user ${user._id}: ${error.message}`);
  }

  return { user, client };
};

// @desc    Register user
// @route   POST /api/v1/auth/register
// @access  Public
export const register = async (req, res, next) => {
  let user;
  try {
    const {
      name,
      email,
      phoneNumber,
      password,
      planId,
      billingCycle,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body;

    // Check if user already exists
    const existingUser = await User.findOne({ phoneNumber });

    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'User with this phone number already exists',
      });
    }

    const plan = await Plan.findOne({ _id: planId, isActive: true });

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Plan not found',
      });
    }

    const subscriptionAmount = getPlanAmount(plan, billingCycle);
    const subscriptionCurrency = getPlanCurrency(plan);
    let verifiedPayment = null;

    if (subscriptionAmount > 0) {
      if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
        return res.status(402).json({
          success: false,
          message: 'Payment is required to activate this plan',
        });
      }

      try {
        verifiedPayment = await verifyRazorpayPayment({
          orderId: razorpay_order_id,
          paymentId: razorpay_payment_id,
          signature: razorpay_signature,
          expectedAmount: subscriptionAmount,
          expectedCurrency: subscriptionCurrency,
        });
      } catch (error) {
        logger.warn(`Payment verification failed for ${phoneNumber}: ${error.message}`);
        return res.status(400).json({
          success: false,
          message: error.message || 'Payment verification failed',
        });
      }

      const existingPayment = await Subscription.findOne({
        'paymentHistory.transactionId': razorpay_payment_id,
      });

      if (existingPayment) {
        return res.status(400).json({
          success: false,
          message: 'This payment has already been used',
        });
      }
    }

    // Create user
    user = await User.create({
      name,
      email,
      phoneNumber,
      password,
      planId: plan._id,
    });

    // Create client for the user
    const client = await Client.create({
      userId: user._id,
      name: name,
      email: email || `${phoneNumber.replace(/[^a-zA-Z0-9]/g, '')}@temp.com`,
      phone: phoneNumber,
      status: 'active',
      plan: plan.name,
      usageLimit: plan.features.messagesPerMonth === -1
        ? 999999999
        : plan.features.messagesPerMonth,
    });

    // Calculate subscription period
    const now = new Date();
    const periodEnd = getPeriodEnd(billingCycle, now);

    // Check if trial is available
    const trialDays = plan.trialDays || 0;
    let trialStart = null;
    let trialEnd = null;
    let status = 'active';

    if (trialDays > 0) {
      trialStart = now;
      trialEnd = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);
      status = 'trial';
    }

    // Create subscription
    const subscription = await Subscription.create({
      clientId: client._id,
      userId: user._id,
      planId: plan._id,
      status,
      billingCycle,
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      trialStart,
      trialEnd,
      billing: {
        amount: subscriptionAmount,
        currency: subscriptionCurrency,
        nextBillingDate: trialEnd || periodEnd,
        lastBillingDate: subscriptionAmount > 0 ? now : null,
        paymentMethod: subscriptionAmount > 0 ? 'razorpay' : 'manual',
        paymentStatus: 'paid',
      },
      paymentHistory: subscriptionAmount > 0 ? [
        {
          amount: subscriptionAmount,
          currency: subscriptionCurrency,
          status: 'paid',
          paymentMethod: 'razorpay',
          transactionId: razorpay_payment_id,
          paidAt: verifiedPayment?.created_at
            ? new Date(verifiedPayment.created_at * 1000)
            : now,
          description: `Online payment for ${plan.displayName || plan.name} ${billingCycle} plan`,
        },
      ] : [],
      metadata: subscriptionAmount > 0 ? {
        razorpay_order_id,
        razorpay_payment_id,
      } : {},
    });

    // Update user with subscription
    user.subscriptionId = subscription._id;
    user.planId = plan._id;
    await user.save();
    
    // Initialize default settings from environment for the new user
    try {
      await Settings.initializeFromEnv(user._id);
      logger.info(`Settings initialized for new user: ${user._id}`);
    } catch (error) {
      logger.error(`Failed to initialize settings for user ${user._id}: ${error.message}`);
      // Don't fail registration if settings initialization fails
    }
    
    // Generate tokens
    const token = generateToken(user._id);
    const refreshToken = generateRefreshToken(user._id);

    // Save refresh token
    user.refreshToken = refreshToken;
    await user.save();

    logger.info(`New user registered: ${user.phoneNumber} with ${plan.name} plan`);

    res.status(201).json({
      success: true,
      message: subscriptionAmount > 0
        ? 'Payment verified and account activated successfully'
        : 'User registered successfully',
      access_token: token,
      refresh_token: refreshToken,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber,
        role: user.role,
        subscriptionId: user.subscriptionId,
        planId: user.planId,
      },
      client,
      subscription: {
        id: subscription._id,
        plan: {
          name: plan.name,
          displayName: plan.displayName,
        },
        status: subscription.status,
        billingCycle: subscription.billingCycle,
        paymentStatus: subscription.billing.paymentStatus,
        trialEnd: subscription.trialEnd,
        currentPeriodEnd: subscription.currentPeriodEnd,
      },
    });
  } catch (error) {
    logger.error(`Register error: ${error.message}`);
    if (user && user._id) {
      try {
        await User.deleteOne({ _id: user._id });
        logger.info(`Cleaned up partially registered user record: ${user._id}`);
      } catch (cleanupError) {
        logger.error(`Failed to clean up user record during register error: ${cleanupError.message}`);
      }
    }
    next(error);
  }
};

// @desc    Login user
// @route   POST /api/v1/auth/login
// @access  Public
export const login = async (req, res, next) => {
  try {
    const { phoneNumber, password } = req.body;

    // Check if user exists
    const user = await User.findOne({ phoneNumber })
      .select('+password')
      .populate('planId', 'name displayName features')
      .populate('subscriptionId');

    if (!user) {
      await writeLoginEvent({ req, identifier: phoneNumber, provider: 'password', status: 'failed', reason: 'user_not_found' });
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials',
      });
    }

    if (user.security?.requireGoogleSignIn && user.googleId) {
      await writeLoginEvent({ req, userId: user._id, identifier: phoneNumber, provider: 'password', status: 'failed', reason: 'google_required' });
      return res.status(403).json({
        success: false,
        message: 'This account requires Google sign-in. Continue with Google to access your workspace.',
        code: 'GOOGLE_SIGN_IN_REQUIRED',
      });
    }
    

    let client;
    if (user.role === 'team-member') {
      client = await Client.findOne({ teamMembers: user._id });
    } else { 
      client = await Client.findOne({ userId: user._id });
    }
    client = await syncLegacyUserWhatsAppConfig(user, client);
    
    // Check if password matches
    const isPasswordMatch = await user?.comparePassword(password) 

    if (!isPasswordMatch) {
      await writeLoginEvent({ req, userId: user._id, identifier: phoneNumber, provider: 'password', status: 'failed', reason: 'invalid_password' });
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials',
      });
    }

    // Check if user is active
    if (user.status !== 'active') {
      await writeLoginEvent({ req, userId: user._id, identifier: phoneNumber, provider: 'password', status: 'failed', reason: 'inactive_account' });
      return res.status(403).json({
        success: false,
        message: 'Account is suspended or inactive',
      });
    }

    // Get subscription details
    let subscription = null;
    if (user.subscriptionId) {
      subscription = await Subscription.findById(user.subscriptionId)
        .populate('planId', 'name displayName features');
      
      // Check if subscription is expired
      const expirationCheck = subscription?.checkExpiration();
      if (expirationCheck?.expired) {
        subscription.status = 'expired';
        await subscription.save();
      }
    }

    if (user.security?.totpEnabled) {
      await writeLoginEvent({ req, userId: user._id, identifier: phoneNumber, provider: 'password', status: 'challenge', reason: 'totp_required' });
      return res.status(200).json({
        success: true,
        requiresTwoFactor: true,
        challengeToken: generateChallengeToken(user._id),
        message: 'Two-factor authentication required',
      });
    }

    // Generate tokens
    const token = generateToken(user._id);
    const refreshToken = generateRefreshToken(user._id);

    // Update last login and refresh token
    user.lastLogin = Date.now();
    user.refreshToken = refreshToken;
    await user.save();
    await createUserSession({ req, userId: user._id, refreshToken, provider: 'password' });
    await writeLoginEvent({ req, userId: user._id, identifier: phoneNumber, provider: 'password', status: 'success' });

    // Get team memberships
    const teamMemberships = await TeamMember.find({
      userId: user._id,
      status: 'accepted',
    })
      .populate('clientId', 'name email')
      .select('clientId role permissions');

    logger.info(`User logged in: ${user.phoneNumber}`);

    res.status(200).json({
      success: true,
      message: 'Login successful',
      access_token: token,
      refresh_token: refreshToken,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber,
        role: user.role,
        onboardingCompleted: user.onboardingCompleted,
        onboardingStep: user.onboardingStep,
      },
      client: client ? client : null,
      subscription: subscription ? {
        id: subscription._id,
        status: subscription.status,
        plan: subscription.planId,
        currentPeriodEnd: subscription.currentPeriodEnd,
        trialEnd: subscription.trialEnd,
        usage: subscription.usage,
      } : null,
      teamMemberships: teamMemberships.map(tm => ({
        clientId: tm.clientId._id,
        clientName: tm.clientId.name,
        role: tm.role,
        permissions: tm.permissions,
      })),
    });
  } catch (error) {
    logger.error(`Login error: ${error.message}`);
    next(error);
  }
};

// @desc    Get current user
// @route   GET /api/v1/auth/me
// @access  Private
export const getMe = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id)
      .populate('planId', 'name displayName features')
      .populate('subscriptionId');

    let client = await Client.findOne({ userId: user._id });
    client = await syncLegacyUserWhatsAppConfig(user, client);

    // Get subscription with usage limits
    let subscription = null;
    let limits = null;
    
    if (user.subscriptionId) {
      subscription = await Subscription.findById(user.subscriptionId)
        .populate('planId');
      
      if (subscription) {
        const messagesLimit = await subscription.checkUsageLimit('messages');
        const conversationsLimit = await subscription.checkUsageLimit('conversations');
        
        limits = {
          messages: messagesLimit,
          conversations: conversationsLimit,
        };
      }
    }

    // Get team memberships
    const teamMemberships = await TeamMember.find({
      userId: user._id,
      status: 'accepted',
    })
      .populate('clientId', 'name email')
      .select('clientId role permissions');

    res.status(200).json({
      success: true,
      data: {
        user,
        client: client ? {
          id: client._id,
          name: client.name,
          email: client.email,
          whatsappConfig: client.whatsappConfig,
        } : null,
        subscription: subscription ? {
          id: subscription._id,
          status: subscription.status,
          plan: subscription.planId,
          currentPeriodEnd: subscription.currentPeriodEnd,
          trialEnd: subscription.trialEnd,
          usage: subscription.usage,
          daysRemaining: subscription.daysRemaining,
        } : null,
        limits,
        teamMemberships: teamMemberships.map(tm => ({
          clientId: tm.clientId._id,
          clientName: tm.clientId.name,
          role: tm.role,
          permissions: tm.permissions,
        })),
      },
    });
  } catch (error) {
    logger.error(`Get me error: ${error.message}`);
    next(error);
  }
};

// @desc    Logout user
// @route   POST /api/v1/auth/logout
// @access  Private
export const logout = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.startsWith('Bearer')
      ? req.headers.authorization.split(' ')[1]
      : null;
    if (token) {
      await UserSession.updateMany(
        { userId: req.user._id, refreshTokenHash: hashToken(token), revokedAt: { $exists: false } },
        { revokedAt: new Date() }
      );
    }
    // Clear refresh token
    req.user.refreshToken = null;
    await req.user.save();

    logger.info(`User logged out: ${req.user.email}`);

    res.status(200).json({
      success: true,
      message: 'Logged out successfully',
    });
  } catch (error) {
    logger.error(`Logout error: ${error.message}`);
    next(error);
  }
};

// @desc    Refresh access token
// @route   POST /api/v1/auth/refresh
// @access  Public
export const refreshToken = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        message: 'Refresh token is required',
      });
    }

    // Verify refresh token
    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);

    // Find user
    const user = await User.findById(decoded.id).select('+refreshToken');

    const session = await UserSession.findOne({
      userId: decoded.id,
      refreshTokenHash: hashToken(refreshToken),
    });

    if (!user || !user.verifyRefreshToken(refreshToken) || session?.revokedAt) {
      return res.status(401).json({
        success: false,
        message: 'Invalid refresh token',
      });
    }

    if (session) {
      session.lastActiveAt = new Date();
      await session.save();
    }

    // Generate new access token
    const newAccessToken = generateToken(user._id);

    res.status(200).json({
      success: true,
      access_token: newAccessToken,
    });
  } catch (error) {
    logger.error(`Refresh token error: ${error.message}`);
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired refresh token',
    });
  }
};

// @desc    Update password
// @route   PUT /api/v1/auth/update-password
// @access  Private
export const updatePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    const user = await User.findById(req.user._id).select('+password');

    // Check current password
    const isPasswordMatch = await user.comparePassword(currentPassword);

    if (!isPasswordMatch) {
      return res.status(401).json({
        success: false,
        message: 'Current password is incorrect',
      });
    }

    // Update password
    user.password = newPassword;
    await user.save();

    logger.info(`Password updated for user: ${user.email}`);

    res.status(200).json({
      success: true,
      message: 'Password updated successfully',
    });
  } catch (error) {
    logger.error(`Update password error: ${error.message}`);
    next(error);
  }
};

// @desc    Verify two-factor challenge
// @route   POST /api/v1/auth/verify-2fa
// @access  Public
export const verifyTwoFactor = async (req, res, next) => {
  try {
    const { challengeToken, code } = req.body;

    if (!challengeToken || !code) {
      return res.status(400).json({
        success: false,
        message: 'Challenge token and verification code are required',
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(challengeToken, process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({
        success: false,
        message: 'Two-factor challenge expired. Please sign in again.',
      });
    }

    if (decoded.purpose !== 'two_factor') {
      return res.status(401).json({
        success: false,
        message: 'Invalid two-factor challenge',
      });
    }

    const user = await User.findById(decoded.id)
      .select('+security.totpSecret +password')
      .populate('planId', 'name displayName features')
      .populate('subscriptionId');

    if (!user || !user.security?.totpEnabled) {
      return res.status(400).json({
        success: false,
        message: 'Two-factor authentication is not enabled',
      });
    }

    const cleanCode = String(code).replace(/\s/g, '');
    const secret = decryptTotpSecret(user.security.totpSecret);
    const totpVerification = await verifyOtp({
      strategy: 'totp',
      token: cleanCode,
      secret,
    });
    const validTotp = Boolean(totpVerification?.valid);
    const validBackup = validTotp ? false : await consumeBackupCode(user, cleanCode);

    if (!validTotp && !validBackup) {
      await writeLoginEvent({ req, userId: user._id, identifier: user.phoneNumber, provider: 'totp', status: 'failed', reason: 'invalid_2fa_code' });
      return res.status(401).json({
        success: false,
        message: 'Invalid two-factor code',
      });
    }

    let client;
    if (user.role === 'team-member') {
      client = await Client.findOne({ teamMembers: user._id });
    } else {
      client = await Client.findOne({ userId: user._id });
    }
    client = await syncLegacyUserWhatsAppConfig(user, client);

    const response = await buildAuthResponse(user, client, req, validBackup ? 'backup_code' : 'totp');
    res.status(200).json({
      success: true,
      message: 'Two-factor verification successful',
      ...response,
    });
  } catch (error) {
    logger.error(`Verify 2FA error: ${error.message}`);
    next(error);
  }
};

// @desc    Get Google OAuth URL
// @route   GET /api/v1/auth/google/url
// @access  Public
export const getGoogleAuthUrl = async (req, res, next) => {
  try {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      return res.status(500).json({
        success: false,
        message: 'Google OAuth is not configured',
      });
    }

    const { mode = 'login', planId, billingCycle } = req.query;
    const state = encodeGoogleState({
      mode,
      planId,
      billingCycle,
      createdAt: Date.now(),
    });

    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      redirect_uri: getGoogleRedirectUri(),
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'offline',
      prompt: mode === 'connect' ? 'consent' : 'select_account',
      state,
    });

    res.status(200).json({
      success: true,
      data: {
        url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      },
    });
  } catch (error) {
    logger.error(`Get Google auth URL error: ${error.message}`);
    next(error);
  }
};

// @desc    Google OAuth login/signup callback
// @route   POST /api/v1/auth/google/callback
// @access  Public or Private for connect mode
export const googleCallback = async (req, res, next) => {
  try {
    const { code, state } = req.body;

    if (!code) {
      return res.status(400).json({
        success: false,
        message: 'Google authorization code is required',
      });
    }

    const parsedState = decodeGoogleState(state);
    const googleProfile = await fetchGoogleProfile(code);

    if (!googleProfile.email_verified) {
      return res.status(400).json({
        success: false,
        message: 'Google account email is not verified',
      });
    }

    if (parsedState.mode === 'connect') {
      const bearerToken = req.headers.authorization?.replace('Bearer ', '');
      let currentUserId = req.user?._id;

      if (!currentUserId && bearerToken) {
        try {
          const decoded = jwt.verify(bearerToken, process.env.JWT_SECRET);
          currentUserId = decoded.id;
        } catch {
          currentUserId = null;
        }
      }

      if (!currentUserId) {
        return res.status(401).json({
          success: false,
          message: 'Please login before connecting Google',
        });
      }

      const existingGoogleUser = await User.findOne({
        googleId: googleProfile.sub,
        _id: { $ne: currentUserId },
      });

      if (existingGoogleUser) {
        return res.status(400).json({
          success: false,
          message: 'This Google account is already connected to another user',
        });
      }

      const user = await User.findById(currentUserId);
      user.googleId = googleProfile.sub;
      user.googleAccount = {
        email: googleProfile.email,
        name: googleProfile.name,
        picture: googleProfile.picture,
        connectedAt: new Date(),
      };
      user.security = {
        ...(user.security || {}),
        allowedProviders: ['password', 'google'],
        updatedAt: new Date(),
      };
      await user.save();

      return res.status(200).json({
        success: true,
        message: 'Google account connected successfully',
        data: {
          user: getPublicUser(user),
        },
      });
    }

    let user = await User.findOne({
      $or: [{ googleId: googleProfile.sub }, { email: googleProfile.email }],
    });
    let client = null;

    if (user) {
      if (!user.googleId) {
        user.googleId = googleProfile.sub;
      }
      user.googleAccount = {
        email: googleProfile.email,
        name: googleProfile.name,
        picture: googleProfile.picture,
        connectedAt: user.googleAccount?.connectedAt || new Date(),
      };
      await user.save();
      client = await Client.findOne({ userId: user._id });
      client = await syncLegacyUserWhatsAppConfig(user, client);
    } else {
      if (!parsedState.planId || !parsedState.billingCycle) {
        return res.status(400).json({
          success: false,
          message: 'Please choose a plan before signing up with Google',
        });
      }

      const created = await createGoogleUserWorkspace({
        googleProfile,
        planId: parsedState.planId,
        billingCycle: parsedState.billingCycle,
      });
      user = created.user;
      client = created.client;
    }

    const payload = await buildAuthResponse(user, client, req, 'google');

    res.status(200).json({
      success: true,
      message: 'Google authentication successful',
      ...payload,
    });
  } catch (error) {
    logger.error(`Google callback error: ${error.message}`);
    next(error);
  }
};

export default {
  register,
  login,
  getMe,
  logout,
  refreshToken,
  updatePassword,
  getGoogleAuthUrl,
  googleCallback,
  verifyTwoFactor,
};
