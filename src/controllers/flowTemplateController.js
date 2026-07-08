import { seedEcommerceFlows } from '../seeders/ecommerceFlows.js';
import VisualBotFlow from '../models/VisualBotFlow.js';
import Client from '../models/Client.js';
import logger from '../utils/logger.js';

// @desc    Get all predefined flow templates
// @route   GET /api/v1/flow-templates
// @access  Private
export const getFlowTemplates = async (req, res, next) => {
  try {
    const templates = [
      {
        id: 'order_tracking',
        name: 'Order Tracking',
        description: 'Help customers track their orders with automated order status lookup',
        category: 'customer_support',
        icon: '📦',
        features: [
          'Order number validation',
          'Real-time tracking integration',
          'Delivery date estimates',
          'Agent handoff option',
        ],
      },
      {
        id: 'product_inquiry',
        name: 'Product Inquiry',
        description: 'Help customers browse products and get detailed information',
        category: 'sales',
        icon: '🛍️',
        features: [
          'Category browsing',
          'Product search',
          'Price and stock info',
          'Sales team connection',
        ],
      },
      {
        id: 'return_refund',
        name: 'Return & Refund',
        description: 'Automate return requests and refund processing',
        category: 'customer_support',
        icon: '🔄',
        features: [
          'Return eligibility check',
          'Automated refund calculation',
          'Shipping label generation',
          'Return tracking',
        ],
      },
      {
        id: 'customer_support',
        name: 'Customer Support',
        description: 'General FAQ and support for common questions',
        category: 'customer_support',
        icon: '💬',
        features: [
          'Shipping information',
          'Payment methods',
          'Account help',
          'Product information',
        ],
      },
      {
        id: 'abandoned_cart',
        name: 'Abandoned Cart Recovery',
        description: 'Re-engage customers who left items in their cart',
        category: 'sales',
        icon: '🛒',
        features: [
          'Cart reminder',
          'Discount offers',
          'Product suggestions',
          'Checkout link',
        ],
      },
    ];

    res.status(200).json({
      success: true,
      data: templates,
      count: templates.length,
    });
  } catch (error) {
    logger.error(`Get flow templates error: ${error.message}`);
    next(error);
  }
};

// @desc    Install predefined flow templates for a client
// @route   POST /api/v1/flow-templates/install
// @access  Private
export const installFlowTemplates = async (req, res, next) => {
  try {
    const { templateIds } = req.body;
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
        message: 'Not authorized to install templates for this client',
      });
    }

    // If no specific templates requested, install all
    const installAll = !templateIds || templateIds.length === 0;

    let result;
    if (installAll) {
      // Install all e-commerce flows
      result = await seedEcommerceFlows(clientId, req.user._id);
    } else {
      // Install specific templates
      const { 
        orderTrackingFlow, 
        productInquiryFlow, 
        returnRefundFlow, 
        customerSupportFlow, 
        abandonedCartFlow 
      } = await import('../seeders/ecommerceFlows.js');

      const templateMap = {
        order_tracking: orderTrackingFlow,
        product_inquiry: productInquiryFlow,
        return_refund: returnRefundFlow,
        customer_support: customerSupportFlow,
        abandoned_cart: abandonedCartFlow,
      };

      const createdFlows = [];

      for (const templateId of templateIds) {
        const flowTemplate = templateMap[templateId];
        if (!flowTemplate) {
          logger.warn(`Template not found: ${templateId}`);
          continue;
        }

        const flow = await VisualBotFlow.create({
          ...flowTemplate,
          clientId,
          metadata: {
            createdBy: req.user._id,
            tags: ['ecommerce', 'template', 'predefined'],
          },
        });

        createdFlows.push(flow);
        logger.info(`Created flow from template: ${flow.name}`);
      }

      result = {
        success: true,
        flows: createdFlows,
        count: createdFlows.length,
      };
    }

    logger.info(`Installed ${result.count} flow templates for client ${clientId}`);

    res.status(201).json({
      success: true,
      message: `Successfully installed ${result.count} flow template(s)`,
      data: result.flows,
      count: result.count,
    });
  } catch (error) {
    logger.error(`Install flow templates error: ${error.message}`);
    next(error);
  }
};

// @desc    Get installed flows from templates
// @route   GET /api/v1/flow-templates/installed
// @access  Private
export const getInstalledTemplates = async (req, res, next) => {
  try {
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
        message: 'Not authorized to view templates for this client',
      });
    }

    // Find flows created from templates
    const installedFlows = await VisualBotFlow.find({
      clientId,
      'metadata.tags': 'template',
    })
      .populate('metadata.createdBy', 'name email')
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      data: installedFlows,
      count: installedFlows.length,
    });
  } catch (error) {
    logger.error(`Get installed templates error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete all template flows for a client
// @route   DELETE /api/v1/flow-templates/installed
// @access  Private
export const deleteInstalledTemplates = async (req, res, next) => {
  try {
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
        message: 'Not authorized to delete templates for this client',
      });
    }

    // Delete all template flows
    const result = await VisualBotFlow.deleteMany({
      clientId,
      'metadata.tags': 'template',
    });

    logger.info(`Deleted ${result.deletedCount} template flows for client ${clientId}`);

    res.status(200).json({
      success: true,
      message: `Deleted ${result.deletedCount} template flow(s)`,
      count: result.deletedCount,
    });
  } catch (error) {
    logger.error(`Delete installed templates error: ${error.message}`);
    next(error);
  }
};
