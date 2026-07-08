import User from '../models/User.js';
import logger from '../utils/logger.js';

// @desc    Send OTP to phone
// @route   POST /api/v1/otp/send
// @access  Private
export const sendOTP = async (req, res, next) => {
  try {
    const { phone } = req.body;

    if (!phone) {
      return res.status(400).json({
        success: false,
        message: 'Phone number is required',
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

// @desc    Verify OTP code
// @route   POST /api/v1/otp/verify
// @access  Private
export const verifyOTP = async (req, res, next) => {
  try {
    const { phone, otp } = req.body;

    if (!phone || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Phone number and OTP are required',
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

export default {
  sendOTP,
  verifyOTP,
};
