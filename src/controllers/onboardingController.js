import User from '../models/User.js';
import Client from '../models/Client.js';
import TeamMember from '../models/TeamMember.js';
import logger from '../utils/logger.js';
import crypto from 'crypto';
import axios from 'axios';

// @desc    Save onboarding progress
// @route   POST /api/v1/onboarding/save-progress
// @access  Private
export const saveOnboardingProgress = async (req, res, next) => {
  try {
    // Support both formats: {step, data} and {currentStep, onboardingData}
    const step = req.body.step || req.body.currentStep;
    const data = req.body.data || req.body.onboardingData;

    if (step === undefined) {
      return res.status(400).json({
        success: false,
        message: 'step or currentStep is required',
      });
    }

    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Update onboarding step and data
    user.onboardingStep = step;
    
    // Merge new data with existing data
    if (data) {
      user.onboardingData = {
        ...user.onboardingData,
        ...data,
      };
    }

    await user.save();

    // Create client when business info is saved
    let client = null;
    if (data?.businessInfo) {
      // Check if client already exists
      client = await Client.findOne({ userId: user._id });
      
      if (!client) {
        // Create new client with business info
        client = await Client.create({
          userId: user._id,
          name: data.businessInfo.companyName,
          email: user.email,
          phone: user.phoneNumber || 'Not provided',
          industry: data.businessInfo.industry,
          companySize: data.businessInfo.companySize,
          website: data.businessInfo.website,
          description: data.businessInfo.description,
          organizationType: user.onboardingData?.organizationType || 'business',
          status: 'pending',
        });
        
        logger.info(`Client created for user ${user.email}: ${client.name}`);
      } else {
        // Update existing client with new business info
        client.name = data.businessInfo.companyName;
        client.industry = data.businessInfo.industry;
        client.companySize = data.businessInfo.companySize;
        client.website = data.businessInfo.website;
        client.description = data.businessInfo.description;
        client.organizationType = user.onboardingData?.organizationType || 'business';
        await client.save();
        
        logger.info(`Client updated for user ${user.email}: ${client.name}`);
      }
    }

    // Update client with WhatsApp config when WhatsApp config is saved
    if (data?.whatsappConfig) {
      // Get or find client
      if (!client) {
        client = await Client.findOne({ userId: user._id });
      }
      
      if (client) {
        // Update WhatsApp configuration
        client.whatsappConfig = {
          businessAccountId: data.whatsappConfig.businessAccountId,
          phoneNumberId: data.whatsappConfig.phoneNumberId,
          accessToken: data.whatsappConfig.accessToken,
          apiVersion: data.whatsappConfig.apiVersion || 'v18.0',
          webhookUrl: data.whatsappConfig.webhookUrl,
          isConnected: true,
          connectedAt: new Date(),
        };
        await client.save();
        
        logger.info(`WhatsApp config updated for client ${client.name}`);
      } else {
        logger.warn(`Client not found for user ${user.email} when updating WhatsApp config`);
      }
    }

    logger.info(`Onboarding progress saved for user ${user.email}, step: ${step}`);

    res.status(200).json({
      success: true,
      message: 'Progress saved successfully',
      data: {
        step: user.onboardingStep,
        currentStep: user.onboardingStep,
        onboardingData: user.onboardingData,
        ...(client && { client }),
      },
    });
  } catch (error) {
    logger.error(`Save onboarding progress error: ${error.message}`);
    next(error);
  }
};

export const getOnboardingProgress = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    logger.info(`Retrieved onboarding progress for ${user.email}: step ${user.onboardingStep}`);

    res.status(200).json({
      success: true,
      data: {
        step: user.onboardingStep,
        currentStep: user.onboardingStep,
        completed: user.onboardingCompleted,
        onboardingCompleted: user.onboardingCompleted,
        onboardingData: user.onboardingData || {},
      },
    });
  } catch (error) {
    logger.error(`Get onboarding progress error: ${error.message}`);
    next(error);
  }
};

// @desc    Get onboarding status
// @route   GET /api/v1/onboarding/status
// @access  Private
export const getOnboardingStatus = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    const userWithLegacyConfig = await User.findById(req.user._id).lean();
    const legacyWhatsappConfig =
      userWithLegacyConfig?.whatsappConfig ||
      userWithLegacyConfig?.onboardingData?.whatsappConfig ||
      {};
    const legacyWhatsappConnected = Boolean(
      legacyWhatsappConfig.isConnected ||
        (legacyWhatsappConfig.businessAccountId &&
          legacyWhatsappConfig.phoneNumberId &&
          legacyWhatsappConfig.accessToken)
    );

    const client = await Client.findOne({ userId: user._id }).select(
      '_id name email phone status whatsappConfig'
    );
    let whatsappConnected = client?.whatsappConfig?.isConnected || false;

    if (client && !whatsappConnected && legacyWhatsappConnected) {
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
      whatsappConnected = true;
    }

    const onboardingCompleted = user.onboardingCompleted || whatsappConnected;

    if (whatsappConnected && !user.onboardingCompleted) {
      user.onboardingCompleted = true;
      user.onboardingStep = Math.max(user.onboardingStep || 0, 6);
      await user.save();
    }

    res.status(200).json({
      success: true,
      data: {
        userId: user._id,
        name: user.name,
        email: user.email,
        phoneVerified: user.phoneVerified,
        onboardingCompleted,
        onboardingStep: user.onboardingStep,
        currentStep: user.onboardingStep,
        onboardingData: user.onboardingData || {},
        hasClient: !!client,
        clientId: client?._id || null,
        clientName: client?.name || null,
        client: client || null,
        whatsappConnected,
        canProceedToStep: user.onboardingStep + 1,
        requiresAction: !onboardingCompleted,
      },
    });
  } catch (error) {
    logger.error(`Get onboarding status error: ${error.message}`);
    next(error);
  }
};

// @desc    Complete onboarding
// @route   POST /api/v1/onboarding/complete
// @access  Private
export const completeOnboarding = async (req, res, next) => {
  try {
    const { businessInfo, whatsappConfig, teamMembers } = req.body;

    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    if (user.onboardingCompleted) {
      return res.status(400).json({
        success: false,
        message: 'Onboarding already completed',
      });
    }

    // Find or create client record
    let client = await Client.findOne({ userId: user._id });
    
    if (!client) {
      // Create client if it doesn't exist (fallback)
      client = await Client.create({
        userId: user._id,
        name: businessInfo?.companyName || user.name,
        email: user.email,
        phone: user.phoneNumber || 'Not provided',
        industry: businessInfo?.industry,
        companySize: businessInfo?.companySize,
        website: businessInfo?.website,
        description: businessInfo?.description,
        organizationType: user.onboardingData?.organizationType || 'business',
      });
      logger.info(`Client created during completion for user ${user.email}`);
    }
    
    // Update client with WhatsApp config if provided
    if (whatsappConfig) {
      client.whatsappConfig = {
        businessAccountId: whatsappConfig.businessAccountId,
        phoneNumberId: whatsappConfig.phoneNumberId,
        accessToken: whatsappConfig.accessToken,
        apiVersion: whatsappConfig.apiVersion || 'v18.0',
        webhookUrl: whatsappConfig.webhookUrl,
        isConnected: true,
        connectedAt: new Date(),
      };
      await client.save();
      logger.info(`WhatsApp config updated for client ${client.name}`);
    }
    
    // Activate client
    client.status = 'active';
    client.organizationType = user.onboardingData?.organizationType || 'business';
    await client.save();

    // Create team member invitations
    if (teamMembers && teamMembers.length > 0) {
      for (const member of teamMembers) {
        const invitationToken = crypto.randomBytes(32).toString('hex');

        await TeamMember.create({
          clientId: client._id,
          email: member.email,
          name: member.name,
          role: member.role || 'agent',
          invitedBy: user._id,
          invitationToken,
        });

        // TODO: Send invitation email
        logger.info(`Team invitation created for ${member.email}`);
      }
    }

    // Mark onboarding as completed
    user.onboardingCompleted = true;
    user.onboardingStep = 6;
    user.onboardingData = {
      businessInfo,
      whatsappConfig: whatsappConfig ? { ...whatsappConfig, accessToken: undefined } : undefined,
      completedAt: new Date(),
    };
    await user.save();

    logger.info(`Onboarding completed for user ${user.email}, client: ${client.name}`);

    res.status(200).json({
      success: true,
      message: 'Onboarding completed successfully',
      data: {
        client,
        user: {
          _id: user._id,
          name: user.name,
          email: user.email,
          onboardingCompleted: user.onboardingCompleted,
        },
      },
    });
  } catch (error) {
    logger.error(`Complete onboarding error: ${error.message}`);
    next(error);
  }
};

// @desc    Verify WhatsApp connection
// @route   POST /api/v1/onboarding/verify-whatsapp
// @access  Private
export const verifyWhatsAppConnection = async (req, res, next) => {
  try {
    const { businessAccountId, phoneNumberId, accessToken } = req.body;

    if (!businessAccountId || !phoneNumberId || !accessToken) {
      return res.status(400).json({
        success: false,
        message: 'Please provide businessAccountId, phoneNumberId, and accessToken',
      });
    }

    // Test connection by fetching phone number details
    const whatsappApiUrl = `https://graph.facebook.com/v18.0/${phoneNumberId}`;

    try {
      const response = await axios.get(whatsappApiUrl, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      const phoneData = response.data;

      logger.info(`WhatsApp connection verified for phone: ${phoneData.display_phone_number}`);

      res.status(200).json({
        success: true,
        message: 'WhatsApp connection verified successfully',
        data: {
          isValid: true,
          phoneNumber: phoneData.display_phone_number,
          verifiedName: phoneData.verified_name,
          codeVerificationStatus: phoneData.code_verification_status,
          qualityRating: phoneData.quality_rating,
        },
      });
    } catch (whatsappError) {
      logger.error(`WhatsApp verification failed: ${whatsappError.message}`);

      return res.status(400).json({
        success: false,
        message: 'Failed to verify WhatsApp connection',
        error: {
          message: whatsappError.response?.data?.error?.message || 'Invalid credentials',
          code: whatsappError.response?.data?.error?.code,
        },
      });
    }
  } catch (error) {
    logger.error(`Verify WhatsApp connection error: ${error.message}`);
    next(error);
  }
};

// @desc    Send phone verification OTP
// @route   POST /api/v1/onboarding/send-otp
// @access  Private
export const sendPhoneVerificationOTP = async (req, res, next) => {
  try {
    const { phone } = req.body;

    if (!phone) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a phone number',
      });
    }

    const user = await User.findById(req.user._id).select('+phoneVerificationOTP +phoneVerificationOTPExpires');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Generate 6-digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    // Set OTP and expiration (10 minutes)
    user.phoneVerificationOTP = otp;
    user.phoneVerificationOTPExpires = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();

    // TODO: Send OTP via SMS/WhatsApp
    // For now, just log it (in production, use Twilio, WhatsApp, etc.)
    logger.info(`OTP for ${phone}: ${otp}`);

    res.status(200).json({
      success: true,
      message: 'OTP sent successfully',
      // Remove this in production
      ...(process.env.NODE_ENV === 'development' && { otp }),
    });
  } catch (error) {
    logger.error(`Send OTP error: ${error.message}`);
    next(error);
  }
};

// @desc    Verify phone OTP
// @route   POST /api/v1/onboarding/verify-otp
// @access  Private
export const verifyPhoneOTP = async (req, res, next) => {
  try {
    const { phone, otp } = req.body;

    if (!phone || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Please provide phone number and OTP',
      });
    }

    const user = await User.findById(req.user._id).select('+phoneVerificationOTP +phoneVerificationOTPExpires');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Check if OTP exists
    if (!user.phoneVerificationOTP) {
      return res.status(400).json({
        success: false,
        message: 'No OTP found. Please request a new one.',
      });
    }

    // Check if OTP is expired
    if (user.phoneVerificationOTPExpires < new Date()) {
      return res.status(400).json({
        success: false,
        message: 'OTP has expired. Please request a new one.',
      });
    }

    // Verify OTP
    if (user.phoneVerificationOTP !== otp) {
      return res.status(400).json({
        success: false,
        message: 'Invalid OTP',
      });
    }

    // Mark phone as verified
    user.phoneVerified = true;
    user.phoneNumber = phone;
    user.phoneVerificationOTP = undefined;
    user.phoneVerificationOTPExpires = undefined;
    await user.save();

    logger.info(`Phone verified for user ${user.email}: ${phone}`);

    res.status(200).json({
      success: true,
      message: 'Phone number verified successfully',
      data: {
        verified: true,
        phone: user.phoneNumber,
      },
    });
  } catch (error) {
    logger.error(`Verify OTP error: ${error.message}`);
    next(error);
  }
};

// @desc    Skip onboarding step
// @route   POST /api/v1/onboarding/skip-step
// @access  Private
export const skipOnboardingStep = async (req, res, next) => {
  try {
    const { step } = req.body;

    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Update to next step
    user.onboardingStep = step + 1;
    await user.save();

    logger.info(`User ${user.email} skipped step ${step}`);

    res.status(200).json({
      success: true,
      message: 'Step skipped successfully',
      data: {
        currentStep: user.onboardingStep,
      },
    });
  } catch (error) {
    logger.error(`Skip step error: ${error.message}`);
    next(error);
  }
};

export default {
  saveOnboardingProgress,
  getOnboardingProgress,
  getOnboardingStatus,
  completeOnboarding,
  verifyWhatsAppConnection,
  sendPhoneVerificationOTP,
  verifyPhoneOTP,
  skipOnboardingStep,
};
