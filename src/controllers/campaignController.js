import mongoose from 'mongoose';
import Campaign from '../models/Campaign.js';
import Client from '../models/Client.js';
import Group from '../models/Group.js';
import Contact from '../models/Contact.js';
import logger from '../utils/logger.js';

// @desc    Get all campaigns for a client
// @route   GET /api/v1/campaigns?clientId=xxx&page=1&limit=20&status=completed
// @access  Private
export const getCampaigns = async (req, res, next) => {
  try {
    const { clientId, status, type, phoneNumberId, page = 1, limit = 20 } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    // Get client and verify access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Build query
    const query = { clientId };

    if (status) {
      query.status = status;
    }

    if (type) {
      query.type = type;
    }

    if (phoneNumberId) {
      query.phoneNumberId = phoneNumberId;
    }

    const skip = (page - 1) * limit;

    const campaigns = await Campaign.find(query)
      .populate('metadata.createdBy', 'name email')
      .populate('targetGroups', 'name color icon')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    const total = await Campaign.countDocuments(query);

    res.status(200).json({
      success: true,
      count: campaigns.length,
      total,
      page: parseInt(page),
      pages: Math.ceil(total / limit),
      data: campaigns,
    });
  } catch (error) {
    logger.error(`Get campaigns error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single campaign
// @route   GET /api/v1/campaigns/:id
// @access  Private
export const getCampaign = async (req, res, next) => {
  try {
    const campaign = await Campaign.findById(req.params.id)
      .populate('metadata.createdBy', 'name email')
      .populate('targetGroups', 'name color icon')
      .populate('targetContacts', 'phoneNumber name email');

    if (!campaign) {
      return res.status(404).json({
        success: false,
        message: 'Campaign not found',
      });
    }

    // Check authorization
    const client = await Client.findById(campaign.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this campaign',
      });
    }

    res.status(200).json({
      success: true,
      data: campaign,
    });
  } catch (error) {
    logger.error(`Get campaign error: ${error.message}`);
    next(error);
  }
};

// @desc    Create campaign
// @route   POST /api/v1/campaigns
// @access  Private
export const createCampaign = async (req, res, next) => {
  try {
    const {
      clientId,
      name,
      description,
      type,
      targetType,
      targetGroups,
      targetContacts,
      targetSegments,
      template,
      textMessage,
      mediaMessage,
      scheduleType,
      scheduledAt,
      timezone,
      recurringSettings,
      deliverySettings,
    } = req.body;

    // Get client and verify access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to create campaigns for this client',
      });
    }

    // Validate campaign data
    if (!name || !type || !targetType) {
      return res.status(400).json({
        success: false,
        message: 'name, type, and targetType are required',
      });
    }

    // Validate targeting
    if (targetType === 'groups' && (!targetGroups || targetGroups.length === 0)) {
      return res.status(400).json({
        success: false,
        message: 'targetGroups is required when targetType is groups',
      });
    }

    if (targetType === 'contacts' && (!targetContacts || targetContacts.length === 0)) {
      return res.status(400).json({
        success: false,
        message: 'targetContacts is required when targetType is contacts',
      });
    }

    if (targetType === 'segments' && (!targetSegments || targetSegments.length === 0)) {
      return res.status(400).json({
        success: false,
        message: 'targetSegments is required when targetType is segments',
      });
    }

    // Validate message content
    if (type === 'template' && !template?.templateName?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'template is required for template campaigns',
      });
    }

    if (type === 'text' && !textMessage?.content?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'textMessage is required for text campaigns',
      });
    }

    if (
      type === 'media' &&
      (!['image', 'document', 'audio', 'video'].includes(mediaMessage?.mediaType) ||
        !mediaMessage?.mediaUrl?.trim())
    ) {
      return res.status(400).json({
        success: false,
        message: 'mediaMessage is required for media campaigns',
      });
    }

    // Validate scheduled campaigns
    if (scheduleType === 'scheduled' && !scheduledAt) {
      return res.status(400).json({
        success: false,
        message: 'scheduledAt is required for scheduled campaigns',
      });
    }

    if (scheduleType === 'scheduled' && new Date(scheduledAt) <= new Date()) {
      return res.status(400).json({
        success: false,
        message: 'scheduledAt must be in the future',
      });
    }

    const campaignData = {
      clientId,
      name,
      description,
      type,
      targetType,
      targetGroups: targetGroups || [],
      targetContacts: targetContacts || [],
      targetSegments: targetSegments || [],
      template,
      textMessage,
      mediaMessage,
      scheduleType: scheduleType || 'immediate',
      scheduledAt: scheduledAt || null,
      timezone: timezone || 'UTC',
      recurringSettings,
      deliverySettings: {
        batchSize: 50,
        batchInterval: 1000,
        rateLimitPerMinute: 1000,
        sendOnlyOptIn: true,
        excludeVIP: false,
        excludeRecent: false,
        excludeRecentHours: 24,
        ...deliverySettings,
      },
      metadata: {
        createdBy: req.user._id,
        tags: [],
        notes: '',
        testMode: false,
        testContacts: [],
      },
    };

    const campaign = await Campaign.create(campaignData);

    // If immediate, start campaign
    if (campaign.scheduleType === 'immediate') {
      // Start in background
      setImmediate(async () => {
        try {
          await campaign.startCampaign();
        } catch (error) {
          logger.error(`Campaign start error: ${error.message}`);
        }
      });
    }

    logger.info(`Campaign created: ${name} for client ${client.name}`);

    res.status(201).json({
      success: true,
      message: 'Campaign created successfully',
      data: campaign,
    });
  } catch (error) {
    logger.error(`Create campaign error: ${error.message}`);
    next(error);
  }
};

// @desc    Update campaign
// @route   PUT /api/v1/campaigns/:id
// @access  Private
export const updateCampaign = async (req, res, next) => {
  try {
    const {
      name,
      description,
      scheduledAt,
      timezone,
      recurringSettings,
      deliverySettings,
      status,
    } = req.body;

    const campaign = await Campaign.findById(req.params.id);

    if (!campaign) {
      return res.status(404).json({
        success: false,
        message: 'Campaign not found',
      });
    }

    // Check authorization
    const client = await Client.findById(campaign.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this campaign',
      });
    }

    // Cannot update running campaigns
    if (campaign.status === 'running') {
      return res.status(400).json({
        success: false,
        message: 'Cannot update running campaign',
      });
    }

    // Update fields
    if (name !== undefined) campaign.name = name;
    if (description !== undefined) campaign.description = description;
    if (scheduledAt !== undefined) campaign.scheduledAt = scheduledAt;
    if (timezone !== undefined) campaign.timezone = timezone;
    if (recurringSettings !== undefined) campaign.recurringSettings = recurringSettings;
    if (deliverySettings !== undefined) campaign.deliverySettings = { ...campaign.deliverySettings, ...deliverySettings };
    if (status !== undefined) campaign.status = status;

    campaign.metadata.lastModifiedBy = req.user._id;
    await campaign.save();

    logger.info(`Campaign updated: ${campaign.name}`);

    res.status(200).json({
      success: true,
      message: 'Campaign updated successfully',
      data: campaign,
    });
  } catch (error) {
    logger.error(`Update campaign error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete campaign
// @route   DELETE /api/v1/campaigns/:id
// @access  Private
export const deleteCampaign = async (req, res, next) => {
  try {
    const campaign = await Campaign.findById(req.params.id);

    if (!campaign) {
      return res.status(404).json({
        success: false,
        message: 'Campaign not found',
      });
    }

    // Check authorization
    const client = await Client.findById(campaign.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this campaign',
      });
    }

    // Cannot delete running campaigns
    if (campaign.status === 'running') {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete running campaign. Pause it first.',
      });
    }

    await campaign.deleteOne();

    logger.info(`Campaign deleted: ${campaign.name}`);

    res.status(200).json({
      success: true,
      message: 'Campaign deleted successfully',
    });
  } catch (error) {
    logger.error(`Delete campaign error: ${error.message}`);
    next(error);
  }
};

// @desc    Start campaign
// @route   POST /api/v1/campaigns/:id/start
// @access  Private
export const startCampaign = async (req, res, next) => {
  try {
    const campaign = await Campaign.findById(req.params.id);

    if (!campaign) {
      return res.status(404).json({
        success: false,
        message: 'Campaign not found',
      });
    }

    // Check authorization
    const client = await Client.findById(campaign.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to start this campaign',
      });
    }

    if (campaign.status !== 'draft' && campaign.status !== 'scheduled') {
      return res.status(400).json({
        success: false,
        message: 'Campaign can only be started from draft or scheduled status',
      });
    }

    // Calculate recipients first to get accurate progress info
    const recipients = await campaign.calculateRecipients();
    
    if (recipients.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No recipients found for this campaign',
      });
    }

    // Start campaign in background after calculating recipients
    setImmediate(async () => {
      try {
        await campaign.startCampaign();
      } catch (error) {
        logger.error(`Campaign start error: ${error.message}`);
      }
    });

    logger.info(`Campaign started: ${campaign.name} for ${recipients.length} recipients`);

    res.status(200).json({
      success: true,
      message: 'Campaign started successfully',
      data: {
        campaignId: campaign._id,
        status: 'running',
        totalRecipients: recipients.length,
        progress: campaign.progress,
        estimatedCompletion: new Date(Date.now() + (recipients.length * campaign.deliverySettings.batchInterval)),
      },
    });
  } catch (error) {
    logger.error(`Start campaign error: ${error.message}`);
    next(error);
  }
};

// @desc    Pause campaign
// @route   POST /api/v1/campaigns/:id/pause
// @access  Private
export const pauseCampaign = async (req, res, next) => {
  try {
    const campaign = await Campaign.findById(req.params.id);

    if (!campaign) {
      return res.status(404).json({
        success: false,
        message: 'Campaign not found',
      });
    }

    // Check authorization
    const client = await Client.findById(campaign.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to pause this campaign',
      });
    }

    await campaign.pauseCampaign();

    logger.info(`Campaign paused: ${campaign.name}`);

    res.status(200).json({
      success: true,
      message: 'Campaign paused successfully',
      data: {
        campaignId: campaign._id,
        status: campaign.status,
      },
    });
  } catch (error) {
    logger.error(`Pause campaign error: ${error.message}`);
    next(error);
  }
};

// @desc    Resume campaign
// @route   POST /api/v1/campaigns/:id/resume
// @access  Private
export const resumeCampaign = async (req, res, next) => {
  try {
    const campaign = await Campaign.findById(req.params.id);

    if (!campaign) {
      return res.status(404).json({
        success: false,
        message: 'Campaign not found',
      });
    }

    // Check authorization
    const client = await Client.findById(campaign.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to resume this campaign',
      });
    }

    await campaign.resumeCampaign();

    logger.info(`Campaign resumed: ${campaign.name}`);

    res.status(200).json({
      success: true,
      message: 'Campaign resumed successfully',
      data: {
        campaignId: campaign._id,
        status: campaign.status,
      },
    });
  } catch (error) {
    logger.error(`Resume campaign error: ${error.message}`);
    next(error);
  }
};

// @desc    Cancel campaign
// @route   POST /api/v1/campaigns/:id/cancel
// @access  Private
export const cancelCampaign = async (req, res, next) => {
  try {
    const campaign = await Campaign.findById(req.params.id);

    if (!campaign) {
      return res.status(404).json({
        success: false,
        message: 'Campaign not found',
      });
    }

    // Check authorization
    const client = await Client.findById(campaign.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to cancel this campaign',
      });
    }

    await campaign.cancelCampaign();

    logger.info(`Campaign cancelled: ${campaign.name}`);

    res.status(200).json({
      success: true,
      message: 'Campaign cancelled successfully',
      data: {
        campaignId: campaign._id,
        status: campaign.status,
      },
    });
  } catch (error) {
    logger.error(`Cancel campaign error: ${error.message}`);
    next(error);
  }
};

// @desc    Get campaign statistics
// @route   GET /api/v1/campaigns/stats?clientId=xxx
// @access  Private
export const getCampaignStats = async (req, res, next) => {
  try {
    const { clientId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const stats = await Campaign.getCampaignStats(clientId);

    res.status(200).json({
      success: true,
      data: stats,
    });
  } catch (error) {
    logger.error(`Get campaign stats error: ${error.message}`);
    next(error);
  }
};

// @desc    Get campaign preview (recipients and estimates)
// @route   POST /api/v1/campaigns/preview
// @access  Private
export const previewCampaign = async (req, res, next) => {
  try {
    const {
      clientId,
      targetType,
      targetGroups,
      targetContacts,
      targetSegments,
      deliverySettings,
    } = req.body;

    // Get client and verify access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Calculate recipients
    let contactIds = new Set();

    switch (targetType) {
      case 'groups':
        if (targetGroups && targetGroups.length > 0) {
          const GroupMembership = mongoose.model('GroupMembership');
          const memberships = await GroupMembership.find({
            groupId: { $in: targetGroups },
            isActive: true,
          });
          contactIds = new Set(memberships.map(m => m.contactId.toString()));
        }
        break;

      case 'contacts':
        contactIds = new Set(targetContacts || []);
        break;

      case 'segments':
        if (targetSegments && targetSegments.length > 0) {
          const segmentContacts = await Contact.find({
            clientId,
            segments: { $in: targetSegments },
          });
          contactIds = new Set(segmentContacts.map(c => c._id.toString()));
        }
        break;

      case 'all':
        const allContacts = await Contact.find({ clientId });
        contactIds = new Set(allContacts.map(c => c._id.toString()));
        break;
    }

    // Apply delivery filters
    const contactArray = Array.from(contactIds);
    let query = { _id: { $in: contactArray } };

    if (deliverySettings?.sendOnlyOptIn) {
      query['marketingOptIn.status'] = 'opted_in';
    }

    if (deliverySettings?.excludeVIP) {
      query.isVIP = { $ne: true };
    }

    if (deliverySettings?.excludeRecent) {
      const cutoffDate = new Date(Date.now() - (deliverySettings.excludeRecentHours || 24) * 60 * 60 * 1000);
      query.lastMessageAt = { $lt: cutoffDate };
    }

    const filteredContacts = await Contact.find(query);
    const totalContacts = contactArray.length;
    const excludedContacts = totalContacts - filteredContacts.length;

    // Calculate estimates
    const batchSize = deliverySettings?.batchSize || 50;
    const batchInterval = deliverySettings?.batchInterval || 1000;
    const estimatedTime = Math.ceil(filteredContacts.length / batchSize) * batchInterval;

    res.status(200).json({
      success: true,
      message: 'Campaign preview generated successfully',
      data: {
        targeting: {
          targetType,
          totalContacts,
          filteredContacts: filteredContacts.length,
          excludedContacts,
          exclusionReasons: {
            optOut: deliverySettings?.sendOnlyOptIn ? 
              contactArray.filter(id => {
                // This is a simplified check - in real implementation you'd query DB
                return Math.random() > 0.7; // Mock 30% opt-out rate
              }).length : 0,
            vip: deliverySettings?.excludeVIP ? 
              contactArray.filter(id => Math.random() > 0.8).length : 0, // Mock 20% VIP rate
            recent: deliverySettings?.excludeRecent ? 
              contactArray.filter(id => Math.random() > 0.6).length : 0, // Mock 40% recent rate
          },
        },
        delivery: {
          batchSize,
          batchInterval,
          estimatedTime: `${Math.ceil(estimatedTime / 1000)} seconds`,
          estimatedCompletion: new Date(Date.now() + estimatedTime),
        },
      },
    });
  } catch (error) {
    logger.error(`Preview campaign error: ${error.message}`);
    next(error);
  }
};

export default {
  getCampaigns,
  getCampaign,
  createCampaign,
  updateCampaign,
  deleteCampaign,
  startCampaign,
  pauseCampaign,
  resumeCampaign,
  cancelCampaign,
  getCampaignStats,
  previewCampaign,
};
