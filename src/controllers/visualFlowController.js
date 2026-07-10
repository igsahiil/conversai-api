import VisualBotFlow from '../models/VisualBotFlow.js';
import FlowSession from '../models/FlowSession.js';
import FlowWebhook from '../models/FlowWebhook.js';
import Client from '../models/Client.js';
import Contact from '../models/Contact.js';
import Conversation from '../models/Conversation.js';
import flowEngine from '../services/flowExecutionEngine.js';
import { normalizePhoneNumber } from '../utils/phoneNumber.js';
import logger from '../utils/logger.js';

// @desc    Create new visual bot flow
// @route   POST /api/v1/visual-flows
// @access  Private
export const createVisualFlow = async (req, res, next) => {
  try {
    const { name, description, flowData, trigger, settings } = req.body;
    const clientId = req.user.clientId || req.body.clientId;

    // Verify client access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin' && req.user.role !== 'super-admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to create flows for this client',
      });
    }

    // Validate flow structure
    if (!flowData || !flowData.startNode || !flowData.nodes) {
      return res.status(400).json({
        success: false,
        message: 'Invalid flow structure. Must include startNode and nodes.',
      });
    }

    const visualFlow = await VisualBotFlow.create({
      clientId,
      name,
      description,
      flowData,
      trigger,
      settings,
      metadata: {
        createdBy: req.user._id,
      },
    });

    logger.info(`Visual flow created: ${visualFlow.name} for client ${clientId}`);

    res.status(201).json({
      success: true,
      message: 'Visual flow created successfully',
      data: visualFlow,
    });
  } catch (error) {
    logger.error(`Create visual flow error: ${error.message}`);
    next(error);
  }
};

// @desc    Get all visual flows for a client
// @route   GET /api/v1/visual-flows
// @access  Private
export const getVisualFlows = async (req, res, next) => {
  try {
    const { page = 1, limit = 20, status, search } = req.query;
    const clientId = req.user.clientId || req.query.clientId;

    // Verify client access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin' && req.user.role !== 'super-admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view flows for this client',
      });
    }

    // Build query
    const query = { clientId };
    if (status) query.status = status;
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
      ];
    }

    const skip = (page - 1) * limit;

    const [flows, total] = await Promise.all([
      VisualBotFlow.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .populate('metadata.createdBy', 'name email')
        .populate('metadata.lastModifiedBy', 'name email'),
      VisualBotFlow.countDocuments(query),
    ]);

    res.status(200).json({
      success: true,
      data: flows,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    logger.error(`Get visual flows error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single visual flow
// @route   GET /api/v1/visual-flows/:id
// @access  Private
export const getVisualFlow = async (req, res, next) => {
  try {
    const flow = await VisualBotFlow.findById(req.params.id)
      .populate('metadata.createdBy', 'name email')
      .populate('metadata.lastModifiedBy', 'name email')
      .populate('metadata.publishedBy', 'name email');

    if (!flow) {
      return res.status(404).json({
        success: false,
        message: 'Flow not found',
      });
    }

    // Check authorization
    const client = await Client.findById(flow.clientId);
    if (req.user.role !== 'admin' && req.user.role !== 'super-admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view this flow',
      });
    }

    res.status(200).json({
      success: true,
      data: flow,
    });
  } catch (error) {
    logger.error(`Get visual flow error: ${error.message}`);
    next(error);
  }
};

// @desc    Update visual flow
// @route   PUT /api/v1/visual-flows/:id
// @access  Private
export const updateVisualFlow = async (req, res, next) => {
  try {
    const flow = await VisualBotFlow.findById(req.params.id);

    if (!flow) {
      return res.status(404).json({
        success: false,
        message: 'Flow not found',
      });
    }

    // Check authorization
    const client = await Client.findById(flow.clientId);
    if (req.user.role !== 'admin' && req.user.role !== 'super-admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this flow',
      });
    }

    // Cannot update published flow directly
    if (flow.status === 'published') {
      return res.status(400).json({
        success: false,
        message: 'Cannot update published flow. Create a new version instead.',
      });
    }

    const { name, description, flowData, trigger, settings } = req.body;

    // Update fields
    if (name) flow.name = name;
    if (description) flow.description = description;
    if (flowData) flow.flowData = flowData;
    if (trigger) flow.trigger = trigger;
    if (settings) flow.settings = { ...flow.settings, ...settings };

    flow.metadata.lastModifiedBy = req.user._id;
    await flow.save();

    logger.info(`Visual flow updated: ${flow.name}`);

    res.status(200).json({
      success: true,
      message: 'Flow updated successfully',
      data: flow,
    });
  } catch (error) {
    logger.error(`Update visual flow error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete visual flow
// @route   DELETE /api/v1/visual-flows/:id
// @access  Private
export const deleteVisualFlow = async (req, res, next) => {
  try {
    const flow = await VisualBotFlow.findById(req.params.id);

    if (!flow) {
      return res.status(404).json({
        success: false,
        message: 'Flow not found',
      });
    }

    // Check authorization
    const client = await Client.findById(flow.clientId);
    if (req.user.role !== 'admin' && req.user.role !== 'super-admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this flow',
      });
    }

    // Check if flow has active sessions
    const activeSessions = await FlowSession.countDocuments({
      flowId: flow._id,
      status: 'active',
    });

    if (activeSessions > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete flow with ${activeSessions} active sessions`,
      });
    }

    await VisualBotFlow.findByIdAndDelete(req.params.id);

    logger.info(`Visual flow deleted: ${flow.name}`);

    res.status(200).json({
      success: true,
      message: 'Flow deleted successfully',
    });
  } catch (error) {
    logger.error(`Delete visual flow error: ${error.message}`);
    next(error);
  }
};

// @desc    Publish visual flow
// @route   POST /api/v1/visual-flows/:id/publish
// @access  Private
export const publishVisualFlow = async (req, res, next) => {
  try {
    const flow = await VisualBotFlow.findById(req.params.id);

    if (!flow) {
      return res.status(404).json({
        success: false,
        message: 'Flow not found',
      });
    }

    // Check authorization
    const client = await Client.findById(flow.clientId);
    if (req.user.role !== 'admin' && req.user.role !== 'super-admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to publish this flow',
      });
    }

    // Debug: Log flow data structure
    logger.info(`[Publish] Flow data structure: ${JSON.stringify({
      startNode: flow.flowData.startNode,
      nodesType: typeof flow.flowData.nodes,
      nodesIsMap: flow.flowData.nodes instanceof Map,
      nodesKeys: flow.flowData.nodes instanceof Map 
        ? Array.from(flow.flowData.nodes.keys()) 
        : Object.keys(flow.flowData.nodes || {}),
    })}`);

    // Validate flow before publishing
    const validation = validateFlowStructure(flow.flowData);
    if (!validation.valid) {
      logger.error(`[Publish] Validation failed: ${JSON.stringify(validation.errors)}`);
      return res.status(400).json({
        success: false,
        message: 'Flow validation failed',
        errors: validation.errors,
      });
    }

    // Deactivate other flows with same trigger if needed
    if (req.body.deactivateOthers) {
      await VisualBotFlow.updateMany(
        {
          clientId: flow.clientId,
          _id: { $ne: flow._id },
          status: 'published',
        },
        {
          'settings.isActive': false,
        }
      );
    }

    await flow.publish(req.user._id);

    logger.info(`Visual flow published: ${flow.name}`);

    res.status(200).json({
      success: true,
      message: 'Flow published successfully',
      data: flow,
    });
  } catch (error) {
    logger.error(`Publish visual flow error: ${error.message}`);
    next(error);
  }
};

// @desc    Create new version of flow
// @route   POST /api/v1/visual-flows/:id/version
// @access  Private
export const createFlowVersion = async (req, res, next) => {
  try {
    const flow = await VisualBotFlow.findById(req.params.id);

    if (!flow) {
      return res.status(404).json({
        success: false,
        message: 'Flow not found',
      });
    }

    // Check authorization
    const client = await Client.findById(flow.clientId);
    if (req.user.role !== 'admin' && req.user.role !== 'super-admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to create version for this flow',
      });
    }

    const newVersion = await flow.createVersion();
    newVersion.metadata.createdBy = req.user._id;
    await newVersion.save();

    logger.info(`New flow version created: ${newVersion.name} v${newVersion.version}`);

    res.status(201).json({
      success: true,
      message: 'New version created successfully',
      data: newVersion,
    });
  } catch (error) {
    logger.error(`Create flow version error: ${error.message}`);
    next(error);
  }
};

// @desc    Get flow analytics
// @route   GET /api/v1/visual-flows/:id/analytics
// @access  Private
export const getFlowAnalytics = async (req, res, next) => {
  try {
    const flow = await VisualBotFlow.findById(req.params.id);

    if (!flow) {
      return res.status(404).json({
        success: false,
        message: 'Flow not found',
      });
    }

    // Check authorization
    const client = await Client.findById(flow.clientId);
    if (req.user.role !== 'admin' && req.user.role !== 'super-admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view analytics for this flow',
      });
    }

    // Get session statistics
    const [
      totalSessions,
      activeSessions,
      completedSessions,
      abandonedSessions,
      recentSessions,
    ] = await Promise.all([
      FlowSession.countDocuments({ flowId: flow._id }),
      FlowSession.countDocuments({ flowId: flow._id, status: 'active' }),
      FlowSession.countDocuments({ flowId: flow._id, status: 'completed' }),
      FlowSession.countDocuments({ flowId: flow._id, status: 'abandoned' }),
      FlowSession.find({ flowId: flow._id })
        .sort({ startedAt: -1 })
        .limit(10)
        .populate('contactId', 'name phoneNumber'),
    ]);

    // Calculate node analytics
    const nodeAnalytics = await calculateNodeAnalytics(flow._id);

    const analytics = {
      flow: {
        name: flow.name,
        version: flow.version,
        status: flow.status,
        isActive: flow.settings.isActive,
      },
      sessions: {
        total: totalSessions,
        active: activeSessions,
        completed: completedSessions,
        abandoned: abandonedSessions,
        completionRate: totalSessions > 0 ? (completedSessions / totalSessions * 100).toFixed(2) : 0,
      },
      nodes: nodeAnalytics,
      recentActivity: recentSessions.map(session => ({
        sessionId: session._id,
        contact: session.contactId,
        status: session.status,
        currentNode: session.currentNode,
        startedAt: session.startedAt,
        lastActivityAt: session.lastActivityAt,
      })),
    };

    res.status(200).json({
      success: true,
      data: analytics,
    });
  } catch (error) {
    logger.error(`Get flow analytics error: ${error.message}`);
    next(error);
  }
};

// @desc    Test flow
// @route   POST /api/v1/visual-flows/:id/test
// @access  Private
export const testFlow = async (req, res, next) => {
  try {
    const { phoneNumber, startMessage } = req.body;

    if (!phoneNumber) {
      return res.status(400).json({
        success: false,
        message: 'Phone number is required for testing',
      });
    }

    const flow = await VisualBotFlow.findById(req.params.id);

    if (!flow) {
      return res.status(404).json({
        success: false,
        message: 'Flow not found',
      });
    }

    // Check authorization
    const client = await Client.findById(flow.clientId);
    if (req.user.role !== 'admin' && req.user.role !== 'super-admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to test this flow',
      });
    }

    // Import flow execution engine
    const flowEngine = (await import('../services/flowExecutionEngine.js')).default;
    
    // Execute flow
    const result = await flowEngine.executeFlow(phoneNumber, startMessage || 'test', 'text');

    res.status(200).json({
      success: true,
      message: 'Flow test executed',
      data: result,
    });
  } catch (error) {
    logger.error(`Test flow error: ${error.message}`);
    next(error);
  }
};

// @desc    Start a selected visual flow for a contact or phone number
// @route   POST /api/v1/visual-flows/:id/start
// @access  Private
export const startFlowForUser = async (req, res, next) => {
  try {
    const {
      contactId,
      phoneNumber,
      countryCode,
      phoneNumberId,
      initialVariables = {},
      restartExisting = true,
      createContactIfMissing = true,
    } = req.body;

    const flow = await VisualBotFlow.findById(req.params.id);

    if (!flow) {
      return res.status(404).json({
        success: false,
        message: 'Flow not found',
      });
    }

    const client = await Client.findById(flow.clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (req.user.role !== 'admin' && req.user.role !== 'super-admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to start this flow',
      });
    }

    if (flow.status !== 'published' || !flow.settings?.isActive) {
      return res.status(400).json({
        success: false,
        message: 'Only active published flows can be started manually',
      });
    }

    let contact = null;
    let normalizedPhone = '';

    if (contactId) {
      contact = await Contact.findOne({ _id: contactId, clientId: flow.clientId });
      if (!contact) {
        return res.status(404).json({
          success: false,
          message: 'Contact not found for this client',
        });
      }
      normalizedPhone = normalizePhoneNumber(contact.phoneNumber, countryCode);
    } else if (phoneNumber) {
      normalizedPhone = normalizePhoneNumber(phoneNumber, countryCode);
      contact = await Contact.findOne({
        clientId: flow.clientId,
        phoneNumber: normalizedPhone,
      });

      if (!contact && createContactIfMissing) {
        contact = await Contact.create({
          clientId: flow.clientId,
          phoneNumber: normalizedPhone,
          phoneNumberId: phoneNumberId || null,
          source: 'api',
          lifecycleStage: 'lead',
          tags: ['facebook-lead'],
        });
      }
    }

    if (!normalizedPhone) {
      return res.status(400).json({
        success: false,
        message: 'Provide contactId or phoneNumber',
      });
    }

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found. Set createContactIfMissing=true to create one.',
      });
    }

    const resolvedPhoneNumberId =
      phoneNumberId ||
      contact.phoneNumberId ||
      flow.trigger?.phoneNumberIds?.[0] ||
      null;

    if (resolvedPhoneNumberId && !contact.phoneNumberId) {
      contact.phoneNumberId = resolvedPhoneNumberId;
      await contact.save();
    }

    const existingSession = await FlowSession.findOne({
      clientId: flow.clientId,
      contactId: contact._id,
      phoneNumber: normalizedPhone,
      status: 'active',
    }).sort({ startedAt: -1 });

    if (existingSession && !restartExisting) {
      return res.status(409).json({
        success: false,
        message: 'This user already has an active flow session',
        data: existingSession,
      });
    }

    if (existingSession && restartExisting) {
      await existingSession.abandon();
    }

    let conversation = null;
    if (resolvedPhoneNumberId) {
      conversation = await Conversation.findOneAndUpdate(
        {
          clientId: flow.clientId,
          phoneNumberId: resolvedPhoneNumberId,
          customerPhone: normalizedPhone,
        },
        {
          $setOnInsert: {
            clientId: flow.clientId,
            phoneNumberId: resolvedPhoneNumberId,
            customerPhone: normalizedPhone,
            customerName: contact.name || null,
            contactId: contact._id,
            source: 'flow',
          },
          $set: {
            contactId: contact._id,
            lastMessageTime: new Date(),
          },
        },
        { new: true, upsert: true }
      );
    }

    const result = await flowEngine.startNewSession(
      flow,
      contact,
      normalizedPhone,
      conversation?._id || null,
      {
        ...initialVariables,
        phoneNumber: normalizedPhone,
        contactId: String(contact._id),
        source: initialVariables.source || 'facebook_ad',
      }
    );

    logger.info(`Visual flow manually started: ${flow.name} for ${normalizedPhone}`);

    res.status(200).json({
      success: true,
      message: 'Flow started successfully',
      data: {
        ...result,
        flowId: flow._id,
        contactId: contact._id,
        conversationId: conversation?._id || null,
        phoneNumber: normalizedPhone,
        phoneNumberId: resolvedPhoneNumberId,
      },
    });
  } catch (error) {
    logger.error(`Start visual flow error: ${error.message}`);
    next(error);
  }
};

// Helper function to validate flow structure
function validateFlowStructure(flowData) {
  const errors = [];

  // Check if startNode exists
  if (!flowData.startNode) {
    errors.push('Start node is required');
  }

  // Check if nodes exist - handle both Map and plain object
  // Note: Mongoose stores Map as plain object in DB, so we need to handle both
  const nodes = flowData.nodes;
  const isMap = nodes instanceof Map;
  const isPlainObject = nodes && typeof nodes === 'object' && !isMap;
  const nodeCount = isMap ? nodes.size : (isPlainObject ? Object.keys(nodes).length : 0);
  
  if (!nodes || nodeCount === 0) {
    errors.push('At least one node is required');
  }

  // Check if startNode exists in nodes
  if (flowData.startNode && nodes) {
    let hasStartNode = false;
    if (isMap) {
      hasStartNode = nodes.has(flowData.startNode);
    } else if (isPlainObject) {
      hasStartNode = flowData.startNode in nodes;
    }
    
    if (!hasStartNode) {
      errors.push(`Start node "${flowData.startNode}" does not exist in nodes. Available nodes: ${isMap ? Array.from(nodes.keys()).join(', ') : Object.keys(nodes).join(', ')}`);
    }
  }

  // Validate each node
  if (nodes) {
    const nodeEntries = isMap ? Array.from(nodes.entries()) : (isPlainObject ? Object.entries(nodes) : []);
    
    nodeEntries.forEach(([nodeId, node]) => {
      if (!node.type) {
        errors.push(`Node ${nodeId}: type is required`);
      }

      // Validate node-specific requirements
      switch (node.type) {
        case 'message':
          if (!node.data?.text) {
            errors.push(`Node ${nodeId}: message text is required`);
          }
          break;
        case 'input':
          if (!node.data?.ask) {
            errors.push(`Node ${nodeId}: input question is required`);
          }
          break;
        case 'buttons':
        case 'list':
          if (!node.data?.options || node.data.options.length === 0) {
            errors.push(`Node ${nodeId}: options are required`);
          }
          break;
        case 'condition':
          if (!node.data?.condition) {
            errors.push(`Node ${nodeId}: condition is required`);
          }
          break;
        case 'webhook':
          if (!node.data?.url) {
            errors.push(`Node ${nodeId}: webhook URL is required`);
          }
          break;
      }
    });
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

// Helper function to calculate node analytics
async function calculateNodeAnalytics(flowId) {
  const sessions = await FlowSession.find({ flowId });
  
  const nodeStats = {};

  sessions.forEach(session => {
    session.executionPath.forEach(step => {
      if (!nodeStats[step.nodeId]) {
        nodeStats[step.nodeId] = {
          visits: 0,
          totalDuration: 0,
          errors: 0,
        };
      }

      nodeStats[step.nodeId].visits++;
      nodeStats[step.nodeId].totalDuration += step.duration || 0;
    });

    session.errors.forEach(error => {
      if (nodeStats[error.nodeId]) {
        nodeStats[error.nodeId].errors++;
      }
    });
  });

  // Calculate averages
  Object.keys(nodeStats).forEach(nodeId => {
    const stats = nodeStats[nodeId];
    stats.averageDuration = stats.visits > 0 ? stats.totalDuration / stats.visits : 0;
  });

  return nodeStats;
}
