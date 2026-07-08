import Client from '../models/Client.js';
import User from '../models/User.js';
import Plan from '../models/Plan.js';
import logger from '../utils/logger.js';
import { getPlanLimit } from '../config/planLimits.js';

// @desc    Get all available plans
// @route   GET /api/v1/plans?clientId=xxx (optional)
// @access  Public
export const getPlans = async (req, res, next) => {
  try {
    const { clientId } = req.query;
    const plans = await Plan.find({ isActive: true }).sort({ order: 1 });

    let currentPlanName = null;
    let currentPlanDetails = null;

    // If clientId is provided, get the current plan
    if (clientId) {
      const client = await Client.findById(clientId);
      if (client) {
        currentPlanName = client.plan;
        // Get the full plan details
        currentPlanDetails = await Plan.findOne({ name: currentPlanName, isActive: true });
        
        logger.info(`Client ${clientId} current plan: ${currentPlanName}`);
      } else {
        logger.warn(`Client not found: ${clientId}`);
      }
    }

    // Mark the current plan in the response
    const plansWithCurrentFlag = plans.map(plan => ({
      ...plan.toObject(),
      isCurrent: currentPlanName === plan.name,
    }));

    res.status(200).json({
      success: true,
      count: plans.length,
      currentPlan: currentPlanDetails,
      data: plansWithCurrentFlag,
    });
  } catch (error) {
    logger.error(`Get plans error: ${error.message}`);
    next(error);
  }
};

// @desc    Get current client's plan details
// @route   GET /api/v1/plans/current
// @access  Private
export const getCurrentPlan = async (req, res, next) => {
  try {
    const { clientId } = req.query;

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

    // Get plan details from database
    const plan = await Plan.findOne({ name: client.plan, isActive: true });
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Plan not found',
      });
    }

    // Get team member count
    const TeamMember = (await import('../models/TeamMember.js')).default;
    const teamMemberCount = await TeamMember.countDocuments({
      clientId,
      status: { $in: ['pending', 'accepted'] },
    });

    // Get contact count
    const Contact = (await import('../models/Contact.js')).default;
    const contactCount = await Contact.countDocuments({ clientId });

    // Get flow count
    const VisualBotFlow = (await import('../models/VisualBotFlow.js')).default;
    const flowCount = await VisualBotFlow.countDocuments({ clientId });

    res.status(200).json({
      success: true,
      data: {
        plan: {
          name: plan.name,
          displayName: plan.displayName,
          description: plan.description,
          price: plan.price,
          features: plan.features,
          limits: plan.limits,
        },
        usage: {
          teamMembers: {
            current: teamMemberCount,
            limit: plan.features.teamMembers,
            percentage: plan.features.teamMembers === -1 ? 0 : Math.round((teamMemberCount / plan.features.teamMembers) * 100),
          },
          messages: {
            current: client.currentUsage || 0,
            limit: plan.features.messagesPerMonth,
            percentage: plan.features.messagesPerMonth === -1 ? 0 : Math.round(((client.currentUsage || 0) / plan.features.messagesPerMonth) * 100),
          },
          contacts: {
            current: contactCount,
            limit: plan.features.contacts,
            percentage: plan.features.contacts === -1 ? 0 : Math.round((contactCount / plan.features.contacts) * 100),
          },
          templates: {
            current: 0, // TODO: Get actual template count
            limit: plan.features.templates,
            percentage: plan.features.templates === -1 ? 0 : 0,
          },
        },
      },
    });
  } catch (error) {
    logger.error(`Get current plan error: ${error.message}`);
    next(error);
  }
};

// @desc    Upgrade/Downgrade client plan
// @route   PUT /api/v1/plans/change
// @access  Private (Owner only)
export const changePlan = async (req, res, next) => {
  try {
    const { clientId, newPlan } = req.body;

    const newPlanName = newPlan;
    if (!clientId || !newPlanName) {
      return res.status(400).json({
        success: false,
        message: 'clientId and newPlanName are required',
      });
    }

    // Validate plan exists in database
    const newPlanData = await Plan.findOne({ name: newPlanName, isActive: true });
    if (!newPlanData) {
      const availablePlans = await Plan.find({ isActive: true }).select('name displayName');
      return res.status(400).json({
        success: false,
        message: 'Invalid plan name',
        availablePlans: availablePlans.map(p => ({ name: p.name, displayName: p.displayName })),
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check if user is the owner
    if (client.userId.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Only the client owner can change the plan',
      });
    }

    const oldPlanName = client.plan;
    const oldPlan = await Plan.findOne({ name: oldPlanName });

    // Check if downgrading and validate current usage
    if (oldPlan && isPlanDowngrade(oldPlan.order, newPlanData.order)) {
      const validationResult = await validateDowngrade(clientId, newPlanData);
      if (!validationResult.valid) {
        return res.status(400).json({
          success: false,
          message: 'Cannot downgrade: Current usage exceeds new plan limits',
          violations: validationResult.violations,
          currentPlan: oldPlanName,
          requestedPlan: newPlanName,
        });
      }
    }

    // Update plan
    client.plan = newPlanName;
    client.usageLimit = newPlanData.features.messagesPerMonth === -1 
      ? 999999999 
      : newPlanData.features.messagesPerMonth;
    
    await client.save();

    logger.info(`Client ${clientId} plan changed from ${oldPlanName} to ${newPlanName}`);

    res.status(200).json({
      success: true,
      message: `Plan ${oldPlanName === newPlanName ? 'updated' : (oldPlan && oldPlan.order < newPlanData.order) ? 'upgraded' : 'downgraded'} successfully`,
      data: {
        oldPlan: oldPlanName,
        newPlan: {
          name: newPlanData.name,
          displayName: newPlanData.displayName,
          description: newPlanData.description,
          price: newPlanData.price,
          features: newPlanData.features,
          limits: newPlanData.limits,
        },
      },
    });
  } catch (error) {
    logger.error(`Change plan error: ${error.message}`);
    next(error);
  }
};

// @desc    Get plan comparison
// @route   GET /api/v1/plans/compare
// @access  Public
export const comparePlans = async (req, res, next) => {
  try {
    const plans = await Plan.find({ isActive: true }).sort({ order: 1 });

    res.status(200).json({
      success: true,
      count: plans.length,
      data: plans,
    });
  } catch (error) {
    logger.error(`Compare plans error: ${error.message}`);
    next(error);
  }
};

// Helper function to check if it's a downgrade
function isPlanDowngrade(currentOrder, newOrder) {
  return currentOrder > newOrder;
}

// Helper function to validate downgrade
async function validateDowngrade(clientId, newPlan) {
  const violations = [];
  const newLimits = newPlan.features;

  // Check team members
  const TeamMember = (await import('../models/TeamMember.js')).default;
  const teamMemberCount = await TeamMember.countDocuments({
    clientId,
    status: { $in: ['pending', 'accepted'] },
  });

  if (newLimits.teamMembers !== -1 && teamMemberCount > newLimits.teamMembers) {
    violations.push({
      resource: 'teamMembers',
      current: teamMemberCount,
      limit: newLimits.teamMembers,
      message: `You have ${teamMemberCount} team members, but the ${newPlan.name} plan allows only ${newLimits.teamMembers}`,
    });
  }

  // Check contacts
  const Contact = (await import('../models/Contact.js')).default;
  const contactCount = await Contact.countDocuments({ clientId });

  if (newLimits.contacts !== -1 && contactCount > newLimits.contacts) {
    violations.push({
      resource: 'contacts',
      current: contactCount,
      limit: newLimits.contacts,
      message: `You have ${contactCount} contacts, but the ${newPlan.name} plan allows only ${newLimits.contacts}`,
    });
  }

  // Check flows
  const VisualBotFlow = (await import('../models/VisualBotFlow.js')).default;
  const flowCount = await VisualBotFlow.countDocuments({ clientId });

  if (newLimits.flows !== -1 && flowCount > newLimits.flows) {
    violations.push({
      resource: 'flows',
      current: flowCount,
      limit: newLimits.flows,
      message: `You have ${flowCount} bot flows, but the ${newPlan.name} plan allows only ${newLimits.flows}`,
    });
  }

  return {
    valid: violations.length === 0,
    violations,
  };
}
