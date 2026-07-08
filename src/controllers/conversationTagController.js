import Conversation from '../models/Conversation.js';
import Client from '../models/Client.js';
import logger from '../utils/logger.js';

// @desc    Add tag to conversation
// @route   POST /api/v1/conversations/:id/tags
// @access  Private
export const addTagToConversation = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { tag } = req.body;

    if (!tag || typeof tag !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Tag is required and must be a string',
      });
    }

    const conversation = await Conversation.findById(id);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    // Check authorization
    const client = await Client.findById(conversation.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this conversation',
      });
    }

    // Check if tag already exists
    if (conversation.tags.includes(tag)) {
      return res.status(400).json({
        success: false,
        message: 'Tag already exists on this conversation',
      });
    }

    // Add tag
    conversation.tags.push(tag);
    await conversation.save();

    logger.info(`Tag "${tag}" added to conversation ${id}`);

    res.status(200).json({
      success: true,
      message: 'Tag added successfully',
      data: {
        conversationId: id,
        tag,
        tags: conversation.tags,
      },
    });
  } catch (error) {
    logger.error(`Add tag to conversation error: ${error.message}`);
    next(error);
  }
};

// @desc    Remove tag from conversation
// @route   DELETE /api/v1/conversations/:id/tags/:tag
// @access  Private
export const removeTagFromConversation = async (req, res, next) => {
  try {
    const { id, tag } = req.params;

    const conversation = await Conversation.findById(id);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    // Check authorization
    const client = await Client.findById(conversation.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this conversation',
      });
    }

    // Check if tag exists
    if (!conversation.tags.includes(tag)) {
      return res.status(404).json({
        success: false,
        message: 'Tag not found on this conversation',
      });
    }

    // Remove tag
    conversation.tags = conversation.tags.filter(t => t !== tag);
    await conversation.save();

    logger.info(`Tag "${tag}" removed from conversation ${id}`);

    res.status(200).json({
      success: true,
      message: 'Tag removed successfully',
      data: {
        conversationId: id,
        removedTag: tag,
        tags: conversation.tags,
      },
    });
  } catch (error) {
    logger.error(`Remove tag from conversation error: ${error.message}`);
    next(error);
  }
};

// @desc    Update conversation tags (replace all tags)
// @route   PUT /api/v1/conversations/:id/tags
// @access  Private
export const updateConversationTags = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { tags } = req.body;

    if (!tags || !Array.isArray(tags)) {
      return res.status(400).json({
        success: false,
        message: 'Tags array is required',
      });
    }

    // Validate all tags are strings
    if (!tags.every(tag => typeof tag === 'string')) {
      return res.status(400).json({
        success: false,
        message: 'All tags must be strings',
      });
    }

    const conversation = await Conversation.findById(id);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    // Check authorization
    const client = await Client.findById(conversation.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this conversation',
      });
    }

    // Update tags
    const oldTags = conversation.tags;
    conversation.tags = tags;
    await conversation.save();

    logger.info(`Tags updated for conversation ${id}: [${oldTags.join(', ')}] -> [${tags.join(', ')}]`);

    res.status(200).json({
      success: true,
      message: 'Tags updated successfully',
      data: {
        conversationId: id,
        oldTags,
        newTags: conversation.tags,
      },
    });
  } catch (error) {
    logger.error(`Update conversation tags error: ${error.message}`);
    next(error);
  }
};

// @desc    Get all tags for a conversation
// @route   GET /api/v1/conversations/:id/tags
// @access  Private
export const getConversationTags = async (req, res, next) => {
  try {
    const { id } = req.params;

    const conversation = await Conversation.findById(id);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    // Check authorization
    const client = await Client.findById(conversation.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this conversation',
      });
    }

    res.status(200).json({
      success: true,
      data: {
        conversationId: id,
        tags: conversation.tags,
        tagCount: conversation.tags.length,
      },
    });
  } catch (error) {
    logger.error(`Get conversation tags error: ${error.message}`);
    next(error);
  }
};

// @desc    Get all unique tags across all conversations for a client
// @route   GET /api/v1/conversations/tags?clientId=xxx
// @access  Private
export const getAllConversationTags = async (req, res, next) => {
  try {
    const { clientId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    // Verify client access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this client',
      });
    }

    // Get all conversations for this client and extract unique tags
    const conversations = await Conversation.find({ clientId });
    const allTags = conversations.flatMap(conv => conv.tags);
    const uniqueTags = [...new Set(allTags)];

    // Get tag usage statistics
    const tagStats = {};
    conversations.forEach(conv => {
      conv.tags.forEach(tag => {
        tagStats[tag] = (tagStats[tag] || 0) + 1;
      });
    });

    res.status(200).json({
      success: true,
      data: {
        clientId,
        totalTags: uniqueTags.length,
        tags: uniqueTags.sort(), // Alphabetical order
        tagStats, // Usage count for each tag
        totalConversations: conversations.length,
        conversationsWithTags: conversations.filter(conv => conv.tags.length > 0).length,
      },
    });
  } catch (error) {
    logger.error(`Get all conversation tags error: ${error.message}`);
    next(error);
  }
};

// @desc    Bulk add tags to multiple conversations
// @route   POST /api/v1/conversations/bulk-tags
// @access  Private
export const bulkAddTags = async (req, res, next) => {
  try {
    const { conversationIds, tags } = req.body;

    if (!conversationIds || !Array.isArray(conversationIds) || conversationIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'conversationIds array is required',
      });
    }

    if (!tags || !Array.isArray(tags) || tags.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'tags array is required',
      });
    }

    // Validate all tags are strings
    if (!tags.every(tag => typeof tag === 'string')) {
      return res.status(400).json({
        success: false,
        message: 'All tags must be strings',
      });
    }

    // Verify access to all conversations
    const conversations = await Conversation.find({ _id: { $in: conversationIds } });
    
    if (conversations.length !== conversationIds.length) {
      return res.status(404).json({
        success: false,
        message: 'One or more conversations not found',
      });
    }

    // Check authorization for all conversations
    const clientIds = [...new Set(conversations.map(conv => conv.clientId))];
    const clients = await Client.find({ _id: { $in: clientIds } });
    
    for (const conversation of conversations) {
      const client = clients.find(c => c._id.toString() === conversation.clientId.toString());
      if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to modify one or more conversations',
        });
      }
    }

    // Add tags to conversations
    const results = [];
    for (const conversation of conversations) {
      const oldTags = [...conversation.tags];
      
      // Add new tags (avoid duplicates)
      tags.forEach(tag => {
        if (!conversation.tags.includes(tag)) {
          conversation.tags.push(tag);
        }
      });
      
      await conversation.save();
      
      results.push({
        conversationId: conversation._id,
        oldTags,
        newTags: conversation.tags,
        addedTags: tags.filter(tag => !oldTags.includes(tag)),
      });
    }

    logger.info(`Bulk added tags [${tags.join(', ')}] to ${results.length} conversations`);

    res.status(200).json({
      success: true,
      message: `Tags added to ${results.length} conversations`,
      data: {
        results,
        totalProcessed: results.length,
        tagsAdded: tags,
      },
    });
  } catch (error) {
    logger.error(`Bulk add tags error: ${error.message}`);
    next(error);
  }
};

// @desc    Bulk remove tags from multiple conversations
// @route   DELETE /api/v1/conversations/bulk-tags
// @access  Private
export const bulkRemoveTags = async (req, res, next) => {
  try {
    const { conversationIds, tags } = req.body;

    if (!conversationIds || !Array.isArray(conversationIds) || conversationIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'conversationIds array is required',
      });
    }

    if (!tags || !Array.isArray(tags) || tags.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'tags array is required',
      });
    }

    // Verify access to all conversations
    const conversations = await Conversation.find({ _id: { $in: conversationIds } });
    
    if (conversations.length !== conversationIds.length) {
      return res.status(404).json({
        success: false,
        message: 'One or more conversations not found',
      });
    }

    // Check authorization for all conversations
    const clientIds = [...new Set(conversations.map(conv => conv.clientId))];
    const clients = await Client.find({ _id: { $in: clientIds } });
    
    for (const conversation of conversations) {
      const client = clients.find(c => c._id.toString() === conversation.clientId.toString());
      if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to modify one or more conversations',
        });
      }
    }

    // Remove tags from conversations
    const results = [];
    for (const conversation of conversations) {
      const oldTags = [...conversation.tags];
      
      // Remove specified tags
      conversation.tags = conversation.tags.filter(tag => !tags.includes(tag));
      
      await conversation.save();
      
      results.push({
        conversationId: conversation._id,
        oldTags,
        newTags: conversation.tags,
        removedTags: tags.filter(tag => oldTags.includes(tag)),
      });
    }

    logger.info(`Bulk removed tags [${tags.join(', ')}] from ${results.length} conversations`);

    res.status(200).json({
      success: true,
      message: `Tags removed from ${results.length} conversations`,
      data: {
        results,
        totalProcessed: results.length,
        tagsRemoved: tags,
      },
    });
  } catch (error) {
    logger.error(`Bulk remove tags error: ${error.message}`);
    next(error);
  }
};
