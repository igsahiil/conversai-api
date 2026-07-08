import User from '../models/User.js';
import logger from '../utils/logger.js';

// Middleware to check if user has completed onboarding
export const requireOnboarding = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    if (!user.onboardingCompleted) {
      return res.status(403).json({
        success: false,
        message: 'Please complete onboarding first',
        error: {
          code: 'ONBOARDING_INCOMPLETE',
          onboardingStep: user.onboardingStep,
          redirectTo: '/onboarding',
        },
      });
    }

    next();
  } catch (error) {
    logger.error(`Check onboarding error: ${error.message}`);
    next(error);
  }
};

// Middleware to check if user has NOT completed onboarding (for onboarding routes)
export const requireIncompleteOnboarding = async (req, res, next) => {
  try {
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
        error: {
          code: 'ONBOARDING_ALREADY_COMPLETED',
          redirectTo: '/dashboard',
        },
      });
    }

    next();
  } catch (error) {
    logger.error(`Check incomplete onboarding error: ${error.message}`);
    next(error);
  }
};

export default {
  requireOnboarding,
  requireIncompleteOnboarding,
};
