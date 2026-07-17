import Client from '../models/Client.js';
import Plan from '../models/Plan.js';
import TeamMember from '../models/TeamMember.js';
import logger from '../utils/logger.js';
import { getPlanLimit, isUnlimited } from '../config/planLimits.js';


/**
 * Middleware to check if client can add more team members based on their plan
 */
export const checkTeamMemberLimit = async (req, res, next) => {
  try {
    const { clientId } = req.body;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    // Get client with plan information
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Get plan details from database
    const plan = await Plan.findOne({ name: client.plan, isActive: true });
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Plan not found',
      });
    }

    const teamMemberLimit = plan.features.teamMembers;

    // If unlimited, allow
    if (teamMemberLimit === -1) {
      return next();
    }

    // Count current active team members (excluding the owner)
    const currentTeamMembersCount = await TeamMember.countDocuments({
      clientId,
      status: { $in: ['pending', 'accepted'] },
    });

    logger.info(`Client ${clientId} (${plan.displayName} plan): ${currentTeamMembersCount}/${teamMemberLimit} team members`);

    // Check if limit is reached
    if (currentTeamMembersCount >= teamMemberLimit) {
      return res.status(403).json({
        success: false,
        message: `Team member limit reached. Your ${plan.displayName} plan allows ${teamMemberLimit} team member${teamMemberLimit > 1 ? 's' : ''}. Please upgrade your plan to add more team members.`,
        error: 'PLAN_LIMIT_REACHED',
        currentCount: currentTeamMembersCount,
        limit: teamMemberLimit,
        plan: plan.name,
        upgradeRequired: true,
      });
    }

    // Attach plan info to request for later use
    req.planInfo = {
      plan: plan.name,
      teamMemberLimit,
      currentTeamMembersCount,
      remainingSlots: teamMemberLimit - currentTeamMembersCount,
    };

    next();
  } catch (error) {
    logger.error(`Check team member limit error: ${error.message}`);
    next(error);
  }
};

/**
 * Middleware to check message usage limits
 */
export const checkMessageLimit = async (req, res, next) => {
  try {
    const { clientId } = req.body;

    if (!clientId) {
      return next();
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return next();
    }

    const messageLimit = getPlanLimit(client.plan, 'messagesPerMonth');

    // If unlimited, allow
    if (isUnlimited(messageLimit)) {
      return next();
    }

    // Check if usage limit is reached
    if (client.currentUsage >= messageLimit) {
      return res.status(403).json({
        success: false,
        message: `Monthly message limit reached. Your ${client.plan} plan allows ${messageLimit} messages per month. Please upgrade your plan.`,
        error: 'MESSAGE_LIMIT_REACHED',
        currentUsage: client.currentUsage,
        limit: messageLimit,
        plan: client.plan,
        upgradeRequired: true,
      });
    }

    next();
  } catch (error) {
    logger.error(`Check message limit error: ${error.message}`);
    next(error);
  }
};

/**
 * Middleware to check contact limits
 */
export const checkContactLimit = async (req, res, next) => {
  try {
    const { clientId } = req.body;

    if (!clientId) {
      return next();
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return next();
    }

    const contactLimit = getPlanLimit(client.plan, 'contacts');

    // If unlimited, allow
    if (isUnlimited(contactLimit)) {
      return next();
    }

    // Count current contacts
    const Contact = (await import('../models/Contact.js')).default;
    const currentContactsCount = await Contact.countDocuments({ clientId });

    if (currentContactsCount >= contactLimit) {
      return res.status(403).json({
        success: false,
        message: `Contact limit reached. Your ${client.plan} plan allows ${contactLimit} contacts. Please upgrade your plan.`,
        error: 'CONTACT_LIMIT_REACHED',
        currentCount: currentContactsCount,
        limit: contactLimit,
        plan: client.plan,
        upgradeRequired: true,
      });
    }

    next();
  } catch (error) {
    logger.error(`Check contact limit error: ${error.message}`);
    next(error);
  }
};
