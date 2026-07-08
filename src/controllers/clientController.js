import Client from '../models/Client.js';
import TeamMember from '../models/TeamMember.js';
import logger from '../utils/logger.js';

// @desc    Get all clients
// @route   GET /api/v1/clients
// @access  Private/Admin
export const getClients = async (req, res, next) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    const query = { userId: req.user._id };

    const clients = await Client.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Client.countDocuments(query);

    res.status(200).json({
      success: true,
      count: clients.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: clients,
    });
  } catch (error) {
    logger.error(`Get clients error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single client
// @route   GET /api/v1/clients/:id
// @access  Private
export const getClient = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.id)
      .populate('userId', 'name email')
      .populate('teamMembers', 'name email phoneNumber avatar status');

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (client.userId._id.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this client',
      });
    }

    res.status(200).json({
      success: true,
      data: client,
    });
  } catch (error) {
    logger.error(`Get client error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single client by user id
// @route   GET /api/v1/clients/user/:id
// @access  Private
export const getClientByUserId = async (req, res, next) => {
  try {
    const client = await Client.findOne({ userId: req.params.id })
      .populate('userId', 'name email');

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (req.params.id !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this client',
      });
    }

    res.status(200).json({
      success: true,
      data: client,
    });
  } catch (error) {
    logger.error(`Get client error: ${error.message}`);
    next(error);
  }
};

// @desc    Create client
// @route   POST /api/v1/clients
// @access  Private
export const createClient = async (req, res, next) => {
  try {
    const { name, email, phone, website, plan } = req.body;

    // Add user ID to request body
    req.body.userId = req.user._id;

    const client = await Client.create({
      name,
      email,
      phone,
      website,
      plan: plan || 'Free',
      userId: req.user._id,
    });

    logger.info(`Client created: ${client.name} by user ${req.user.email}`);

    res.status(201).json({
      success: true,
      message: 'Client created successfully',
      data: client,
    });
  } catch (error) {
    logger.error(`Create client error: ${error.message}`);
    next(error);
  }
};

// @desc    Update client
// @route   PUT /api/v1/clients/:id
// @access  Private
export const updateClient = async (req, res, next) => {
  try {
    let client = await Client.findById(req.params.id);

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this client',
      });
    }

    client = await Client.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true,
    });

    logger.info(`Client updated: ${client.name}`);

    res.status(200).json({
      success: true,
      message: 'Client updated successfully',
      data: client,
    });
  } catch (error) {
    logger.error(`Update client error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete client
// @route   DELETE /api/v1/clients/:id
// @access  Private/Admin
export const deleteClient = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.id);

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this client',
      });
    }

    await client.deleteOne();

    logger.info(`Client deleted: ${client.name}`);

    res.status(200).json({
      success: true,
      message: 'Client deleted successfully',
    });
  } catch (error) {
    logger.error(`Delete client error: ${error.message}`);
    next(error);
  }
};

// @desc    Get client usage statistics
// @route   GET /api/v1/clients/:id/usage
// @access  Private
export const getClientUsage = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.id);

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this client usage',
      });
    }

    const usageData = {
      currentUsage: client.currentUsage,
      usageLimit: client.usageLimit,
      usagePercentage: client.usagePercentage,
      remainingMessages: client.usageLimit - client.currentUsage,
      plan: client.plan,
      status: client.status,
    };

    res.status(200).json({
      success: true,
      data: usageData,
    });
  } catch (error) {
    logger.error(`Get client usage error: ${error.message}`);
    next(error);
  }
};

// @desc    Reset client usage
// @route   POST /api/v1/clients/:id/reset-usage
// @access  Private/Admin
export const resetClientUsage = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.id);

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to reset this client usage',
      });
    }

    await client.resetUsage();

    logger.info(`Client usage reset: ${client.name}`);

    res.status(200).json({
      success: true,
      message: 'Client usage reset successfully',
      data: client,
    });
  } catch (error) {
    logger.error(`Reset client usage error: ${error.message}`);
    next(error);
  }
};

export default {
  getClients,
  getClient,
  createClient,
  updateClient,
  deleteClient,
  getClientUsage,
  resetClientUsage,
};
