import Channel from '../models/Channel.js';
import Client from '../models/Client.js';
import Campaign from '../models/Campaign.js';
import logger from '../utils/logger.js';
import axios from 'axios';

// @desc    Get all channels for a client
// @route   GET /api/v1/channels?clientId=xxx
// @access  Private
export const getChannels = async (req, res, next) => {
  try {
    const { clientId, category, status, search } = req.query;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip = (page - 1) * limit;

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

    // Check authorization
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access channels for this client',
      });
    }

    // Build query
    const query = { clientId };

    if (category) {
      query.category = category;
    }

    if (status) {
      query.status = status;
    }

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
      ];
    }

    const channels = await Channel.find(query)
      .sort({ name: 1 })
      .skip(skip)
      .limit(limit)
      .populate('metadata.createdBy', 'name email')
      .populate('metadata.lastModifiedBy', 'name email');

    const total = await Channel.countDocuments(query);

    res.status(200).json({
      success: true,
      count: channels.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: channels,
    });
  } catch (error) {
    logger.error(`Get channels error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single channel
// @route   GET /api/v1/channels/:id
// @access  Private
export const getChannel = async (req, res, next) => {
  try {
    const channel = await Channel.findById(req.params.id)
      .populate('metadata.createdBy', 'name email')
      .populate('metadata.lastModifiedBy', 'name email');

    if (!channel) {
      return res.status(404).json({
        success: false,
        message: 'Channel not found',
      });
    }

    // Check authorization
    const client = await Client.findById(channel.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this channel',
      });
    }

    res.status(200).json({
      success: true,
      data: channel,
    });
  } catch (error) {
    logger.error(`Get channel error: ${error.message}`);
    next(error);
  }
};

// @desc    Create a new channel
// @route   POST /api/v1/channels
// @access  Private
export const createChannel = async (req, res, next) => {
  try {
    const {
      clientId,
      channelId,
      name,
      description,
      category,
      profilePictureUrl,
      inviteLink,
      settings,
      tags,
      notes,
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
        message: 'Not authorized to create channels for this client',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client',
      });
    }

    // Verify channel exists with WhatsApp API
    const whatsappCreds = client.getDecryptedWhatsAppCredentials();
    try {
      const response = await axios.get(
        `https://graph.facebook.com/${whatsappCreds.apiVersion}/${channelId}`,
        {
          headers: {
            'Authorization': `Bearer ${whatsappCreds.accessToken}`,
          },
        }
      );

      const whatsappChannel = response.data;
      
      // Create channel with WhatsApp data
      const channel = await Channel.create({
        clientId,
        channelId,
        name: name || whatsappChannel.name,
        description: description || whatsappChannel.description,
        category: category || 'business',
        profilePictureUrl: profilePictureUrl || whatsappChannel.picture_url,
        inviteLink: inviteLink || whatsappChannel.invite_link,
        isVerified: whatsappChannel.verified || false,
        followerCount: whatsappChannel.follower_count || 0,
        settings: settings || {
          allowComments: true,
          allowReactions: true,
          allowSharing: true,
        },
        metadata: {
          createdBy: req.user._id,
          tags: tags || [],
          notes,
          whatsappData: whatsappChannel,
        },
      });

      res.status(201).json({
        success: true,
        data: channel,
      });
    } catch (apiError) {
      logger.error(`WhatsApp API error: ${apiError.response?.data?.error?.message || apiError.message}`);
      return res.status(400).json({
        success: false,
        message: 'Failed to verify channel with WhatsApp API',
        error: apiError.response?.data?.error?.message || apiError.message,
      });
    }
  } catch (error) {
    logger.error(`Create channel error: ${error.message}`);
    next(error);
  }
};

// @desc    Send message to channel
// @route   POST /api/v1/channels/:id/send-message
// @access  Private
export const sendChannelMessage = async (req, res, next) => {
  try {
    const { messageType, content, templateName, language, components, mediaUrl, mediaType, caption } = req.body;

    const channel = await Channel.findById(req.params.id);
    if (!channel) {
      return res.status(404).json({
        success: false,
        message: 'Channel not found',
      });
    }

    // Check authorization
    const client = await Client.findById(channel.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to send messages to this channel',
      });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client',
      });
    }

    const whatsappCreds = client.getDecryptedWhatsAppCredentials();

    // Build message payload
    let payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'channel',
      to: channel.channelId,
    };

    switch (messageType) {
      case 'text':
        payload = {
          ...payload,
          type: 'text',
          text: {
            body: content,
            preview_url: false,
          },
        };
        break;

      case 'template':
        payload = {
          ...payload,
          type: 'template',
          template: {
            name: templateName,
            language: {
              code: language || 'en_US',
            },
            components: components || [],
          },
        };
        break;

      case 'media':
        payload = {
          ...payload,
          type: mediaType,
          [mediaType]: {
            link: mediaUrl,
            caption: caption,
          },
        };
        break;

      default:
        return res.status(400).json({
          success: false,
          message: 'Invalid message type',
        });
    }

    // Send message via WhatsApp API
    try {
      const response = await axios.post(
        `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappCreds.phoneNumberId}/messages`,
        payload,
        {
          headers: {
            'Authorization': `Bearer ${whatsappCreds.accessToken}`,
            'Content-Type': 'application/json',
          },
        }
      );

      if (!response.data || !response.data.messages || !response.data.messages[0]) {
        throw new Error('Invalid response from WhatsApp API');
      }

      // Update channel stats
      await channel.updateStats({
        views: 0, // Will be updated when webhook received
        reactions: 0,
        shares: 0,
      });

      res.status(200).json({
        success: true,
        message: 'Message sent to channel successfully',
        data: {
          messageId: response.data.messages[0].id,
          channel: channel.getChannelInfo(),
        },
      });
    } catch (apiError) {
      logger.error(`WhatsApp API error: ${apiError.response?.data?.error?.message || apiError.message}`);
      return res.status(400).json({
        success: false,
        message: 'Failed to send message to channel',
        error: apiError.response?.data?.error?.message || apiError.message,
      });
    }
  } catch (error) {
    logger.error(`Send channel message error: ${error.message}`);
    next(error);
  }
};

// @desc    Create channel campaign
// @route   POST /api/v1/channels/:id/create-campaign
// @access  Private
export const createChannelCampaign = async (req, res, next) => {
  try {
    const {
      name,
      description,
      messageType,
      content,
      templateName,
      language,
      components,
      mediaUrl,
      mediaType,
      caption,
      deliverySettings,
    } = req.body;

    const channel = await Channel.findById(req.params.id);
    if (!channel) {
      return res.status(404).json({
        success: false,
        message: 'Channel not found',
      });
    }

    // Check authorization
    const client = await Client.findById(channel.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to create campaigns for this channel',
      });
    }

    // Create campaign
    const campaign = await Campaign.create({
      clientId: channel.clientId,
      name: name || `Channel Campaign: ${channel.name}`,
      description: description || `Sending ${messageType} message to channel "${channel.name}"`,
      type: messageType,
      targetType: 'channels',
      targetChannels: [channel._id],
      template: messageType === 'template' ? {
        templateName,
        language: language || 'en_US',
        components: components || [],
      } : undefined,
      textMessage: messageType === 'text' ? {
        content,
        previewUrl: false,
      } : undefined,
      mediaMessage: messageType === 'media' ? {
        mediaUrl,
        mediaType,
        caption,
      } : undefined,
      deliverySettings: deliverySettings || {
        batchSize: 1,
        batchInterval: 1000,
        rateLimitPerMinute: 1000,
      },
      metadata: {
        createdBy: req.user._id,
      },
    });

    res.status(201).json({
      success: true,
      data: campaign,
    });
  } catch (error) {
    logger.error(`Create channel campaign error: ${error.message}`);
    next(error);
  }
};

// @desc    Get channel stats
// @route   GET /api/v1/channels/:id/stats
// @access  Private
export const getChannelStats = async (req, res, next) => {
  try {
    const channel = await Channel.findById(req.params.id);
    if (!channel) {
      return res.status(404).json({
        success: false,
        message: 'Channel not found',
      });
    }

    // Check authorization
    const client = await Client.findById(channel.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access stats for this channel',
      });
    }

    res.status(200).json({
      success: true,
      data: {
        channel: channel.getChannelInfo(),
        stats: channel.stats,
      },
    });
  } catch (error) {
    logger.error(`Get channel stats error: ${error.message}`);
    next(error);
  }
};

// @desc    Update channel
// @route   PUT /api/v1/channels/:id
// @access  Private
export const updateChannel = async (req, res, next) => {
  try {
    const {
      name,
      description,
      category,
      profilePictureUrl,
      inviteLink,
      settings,
      tags,
      notes,
    } = req.body;

    const channel = await Channel.findById(req.params.id);
    if (!channel) {
      return res.status(404).json({
        success: false,
        message: 'Channel not found',
      });
    }

    // Check authorization
    const client = await Client.findById(channel.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this channel',
      });
    }

    // Update fields
    if (name !== undefined) channel.name = name;
    if (description !== undefined) channel.description = description;
    if (category !== undefined) channel.category = category;
    if (profilePictureUrl !== undefined) channel.profilePictureUrl = profilePictureUrl;
    if (inviteLink !== undefined) channel.inviteLink = inviteLink;
    if (settings !== undefined) channel.settings = settings;
    if (tags !== undefined) channel.metadata.tags = tags;
    if (notes !== undefined) channel.metadata.notes = notes;

    channel.metadata.lastModifiedBy = req.user._id;
    await channel.save();

    res.status(200).json({
      success: true,
      data: channel,
    });
  } catch (error) {
    logger.error(`Update channel error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete channel
// @route   DELETE /api/v1/channels/:id
// @access  Private
export const deleteChannel = async (req, res, next) => {
  try {
    const channel = await Channel.findById(req.params.id);
    if (!channel) {
      return res.status(404).json({
        success: false,
        message: 'Channel not found',
      });
    }

    // Check authorization
    const client = await Client.findById(channel.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this channel',
      });
    }

    await Channel.findByIdAndDelete(req.params.id);

    res.status(200).json({
      success: true,
      message: 'Channel deleted successfully',
    });
  } catch (error) {
    logger.error(`Delete channel error: ${error.message}`);
    next(error);
  }
};

export default {
  getChannels,
  getChannel,
  createChannel,
  sendChannelMessage,
  createChannelCampaign,
  getChannelStats,
  updateChannel,
  deleteChannel,
};
