import Template from '../models/Template.js';
import Client from '../models/Client.js';
import Subscription from '../models/Subscription.js';
import logger from '../utils/logger.js';
import axios from 'axios';
import { createNotification } from '../services/notificationService.js';

const getTemplateLimit = async (clientId) => {
  const subscription = await Subscription.findOne({
    clientId,
    status: { $in: ['active', 'trial', 'past_due'] },
  })
    .populate('planId')
    .sort({ createdAt: -1 });

  return subscription?.planId?.features?.templates ?? 0;
};

const ensureTemplateSlot = async (clientId, res) => {
  const limit = await getTemplateLimit(clientId);
  const count = await Template.countDocuments({ clientId });

  if (limit !== -1 && count >= limit) {
    res.status(403).json({
      success: false,
      code: 'PLAN_LIMIT_REACHED',
      message: `Your plan allows ${limit} template${limit === 1 ? '' : 's'}. Upgrade your plan to create more.`,
    });
    return false;
  }

  return true;
};

// @desc    Get all templates (fetches from local database)
// @route   GET /api/v1/templates?clientId=xxx
// @access  Private
export const getTemplates = async (req, res, next) => {
  try {
    const { clientId, status, category, name, whatsappBusinessAccountId } = req.query;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 100;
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

    const isAdmin = ['admin', 'super-admin'].includes(req.user.role);
    if (!isAdmin && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access templates for this client',
      });
    }

    // Build query for database
    const query = { clientId };

    // Add filters if provided
    if (status) {
      query.status = status;
    }
    if (category) {
      query.category = category;
    }
    if (name) {
      query.name = { $regex: name, $options: 'i' }; // Case-insensitive search
    }
    if (whatsappBusinessAccountId) {
      query.whatsappBusinessAccountId = whatsappBusinessAccountId;
    }

    // Fetch templates from database
    const templates = await Template.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Template.countDocuments(query);
    const summaryRows = await Template.aggregate([
      {
        $match: {
          clientId: client._id,
          ...(whatsappBusinessAccountId ? { whatsappBusinessAccountId } : {}),
        },
      },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    const summary = summaryRows.reduce(
      (result, row) => ({ ...result, [row._id.toLowerCase()]: row.count }),
      { approved: 0, pending: 0, draft: 0, rejected: 0 }
    );

    res.status(200).json({
      success: true,
      count: templates.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: templates,
      summary: { ...summary, total: Object.values(summary).reduce((sum, value) => sum + value, 0) },
      source: 'database',
    });
  } catch (error) {
    logger.error(`Get templates error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single template
// @route   GET /api/v1/templates/:id
// @access  Private
export const getTemplate = async (req, res, next) => {
  try {
    const template = await Template.findById(req.params.id)
      .populate('clientId', 'name email');

    if (!template) {
      return res.status(404).json({
        success: false,
        message: 'Template not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin') {
      const client = await Client.findById(template.clientId._id);
      if (client.userId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to access this template',
        });
      }
    }

    res.status(200).json({
      success: true,
      data: template,
    });
  } catch (error) {
    logger.error(`Get template error: ${error.message}`);
    next(error);
  }
};

// @desc    Create template (locally)
// @route   POST /api/v1/templates
// @access  Private
export const createTemplate = async (req, res, next) => {
  try {
    const { name, category, language, content, variables, clientId, whatsappBusinessAccountId } = req.body;

    // Verify client exists and user has access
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
        message: 'Not authorized to create template for this client',
      });
    }

    if (!(await ensureTemplateSlot(client._id, res))) return;

    const existingTemplate = await Template.findOne({
      clientId,
      name,
      language: language || 'en',
      ...(whatsappBusinessAccountId ? { whatsappBusinessAccountId } : {}),
    });

    if (existingTemplate) {
      return res.status(409).json({
        success: false,
        message: 'Template already exists for this WhatsApp Business Account and language',
      });
    }

    const template = await Template.create({
      name,
      category,
      language: language || 'en',
      content,
      variables,
      clientId,
      whatsappBusinessAccountId,
      status: 'DRAFT',
    });

    logger.info(`Template created: ${template.name} by user ${req.user.email}`);
    await createNotification({
      clientId,
      type: 'template',
      action: 'created',
      title: `Template created: ${template.name}`,
      description: `${template.category} template was saved as draft.`,
      link: '/admin/templates',
      metadata: { templateId: template._id, status: template.status },
    });

    res.status(201).json({
      success: true,
      message: 'Template created successfully',
      data: template,
    });
  } catch (error) {
    logger.error(`Create template error: ${error.message}`);
    next(error);
  }
};

// @desc    Update template
// @route   PUT /api/v1/templates/:id
// @access  Private
export const updateTemplate = async (req, res, next) => {
  try {
    let template = await Template.findById(req.params.id);

    if (!template) {
      return res.status(404).json({
        success: false,
        message: 'Template not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin') {
      const client = await Client.findById(template.clientId);
      if (client.userId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to update this template',
        });
      }
    }

    // Don't allow updating approved templates
    if (template.status === 'APPROVED') {
      return res.status(400).json({
        success: false,
        message: 'Cannot update approved templates. Create a new version instead.',
      });
    }

    template = await Template.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true,
    });

    logger.info(`Template updated: ${template.name}`);
    await createNotification({
      clientId: template.clientId,
      type: 'template',
      action: 'updated',
      title: `Template updated: ${template.name}`,
      description: 'Template details were updated.',
      link: `/admin/templates/${template._id}`,
      metadata: { templateId: template._id, status: template.status },
    });

    res.status(200).json({
      success: true,
      message: 'Template updated successfully',
      data: template,
    });
  } catch (error) {
    logger.error(`Update template error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete template
// @route   DELETE /api/v1/templates/:id
// @access  Private
export const deleteTemplate = async (req, res, next) => {
  try {
    const template = await Template.findById(req.params.id);

    if (!template) {
      return res.status(404).json({
        success: false,
        message: 'Template not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin') {
      const client = await Client.findById(template.clientId);
      if (client.userId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to delete this template',
        });
      }
    }

    await template.deleteOne();

    logger.info(`Template deleted: ${template.name}`);
    await createNotification({
      clientId: template.clientId,
      type: 'template',
      action: 'deleted',
      title: `Template deleted: ${template.name}`,
      description: 'Template was removed from this workspace.',
      link: '/admin/templates',
      metadata: { templateId: template._id },
    });

    res.status(200).json({
      success: true,
      message: 'Template deleted successfully',
    });
  } catch (error) {
    logger.error(`Delete template error: ${error.message}`);
    next(error);
  }
};

// @desc    Get templates by client
// @route   GET /api/v1/templates/client/:id
// @access  Private
export const getTemplatesByClient = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.id);

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    const query = { clientId: req.params.id };
    if (req.query.whatsappBusinessAccountId) {
      query.whatsappBusinessAccountId = req.query.whatsappBusinessAccountId;
    }

    const templates = await Template.find(query)
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: templates.length,
      data: templates,
    });
  } catch (error) {
    logger.error(`Get templates by client error: ${error.message}`);
    next(error);
  }
};

// @desc    Submit template for approval (to WhatsApp Business API)
// @route   POST /api/v1/templates/:id/submit
// @access  Private
export const submitTemplateForApproval = async (req, res, next) => {
  try {
    const template = await Template.findById(req.params.id);

    if (!template) {
      return res.status(404).json({
        success: false,
        message: 'Template not found',
      });
    }

    // Get client
    const client = await Client.findById(template.clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin') {
      if (client.userId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to submit this template',
        });
      }
    }

    if (template.status !== 'DRAFT') {
      return res.status(400).json({
        success: false,
        message: 'Only draft templates can be submitted for approval',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client. Please connect first.',
      });
    }

    // Get WhatsApp credentials
    const whatsappCreds = client.getDecryptedWhatsAppCredentials();
    const whatsappBusinessAccountId =
      template.whatsappBusinessAccountId || whatsappCreds.businessAccountId;

    // Build WhatsApp API payload
    const components = [];

    // Add header component if exists
    if (template.content.header && template.content.header.text) {
      components.push({
        type: 'HEADER',
        format: template.content.header.format || 'TEXT',
        text: template.content.header.text,
      });
    }

    // Add body component (required)
    const bodyComponent = {
      type: 'BODY',
      text: template.content.body,
    };

    // Add examples for body variables
    if (template.variables && template.variables.length > 0) {
      bodyComponent.example = {
        body_text: [template.variables.map(v => v.example)],
      };
    }

    components.push(bodyComponent);

    // Add footer component if exists
    if (template.content.footer) {
      components.push({
        type: 'FOOTER',
        text: template.content.footer,
      });
    }

    // Add buttons component if exists
    if (template.content.buttons && template.content.buttons.length > 0) {
      components.push({
        type: 'BUTTONS',
        buttons: template.content.buttons.map(btn => {
          const button = { type: btn.type, text: btn.text };
          if (btn.url) button.url = btn.url;
          if (btn.phoneNumber) button.phone_number = btn.phoneNumber;
          return button;
        }),
      });
    }

    // Prepare WhatsApp API request
    const whatsappPayload = {
      name: template.name,
      category: template.category,
      language: template.language,
      components: components,
    };

    // Submit to WhatsApp Business API
    const whatsappApiUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappBusinessAccountId}/message_templates`;
    
    const response = await axios.post(whatsappApiUrl, whatsappPayload, {
      headers: {
        'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    // Update template with WhatsApp template ID and status
    template.whatsappTemplateId = response.data.id;
    template.status = response.data.status || 'PENDING';
    template.whatsappBusinessAccountId = whatsappBusinessAccountId;
    await template.save();

    logger.info(`Template submitted to WhatsApp: ${template.name}, ID: ${response.data.id}`);
    await createNotification({
      clientId: template.clientId,
      type: 'template',
      action: 'submitted',
      title: `Template submitted: ${template.name}`,
      description: `Submitted to WhatsApp for approval. Current status: ${template.status}.`,
      link: `/admin/templates/${template._id}`,
      metadata: { templateId: template._id, whatsappTemplateId: template.whatsappTemplateId, status: template.status },
    });

    res.status(200).json({
      success: true,
      message: 'Template submitted to WhatsApp for approval',
      data: template,
      whatsappResponse: response.data,
    });
  } catch (error) {
    logger.error(`Submit template error: ${error.message}`);
    
    if (error.response) {
      return res.status(error.response.status).json({
        success: false,
        message: 'Failed to submit template to WhatsApp',
        error: error.response.data,
      });
    }
    
    next(error);
  }
};

// @desc    Sync templates from WhatsApp Business API
// @route   POST /api/v1/templates/sync/:id
// @access  Private
export const syncTemplatesFromWhatsApp = async (req, res, next) => {
  try {
    const { id } = req.params;

    const client = await Client.findById(id);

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
        message: 'Not authorized to sync templates for this client',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client. Please connect first.',
      });
    }

    // Get WhatsApp credentials from client
    const whatsappCreds = client.getDecryptedWhatsAppCredentials();
    const whatsappBusinessAccountId = req.body.whatsappBusinessAccountId || whatsappCreds.businessAccountId;

    // Fetch templates from WhatsApp Business API
    const whatsappApiUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappBusinessAccountId}/message_templates`;
    
    const response = await axios.get(whatsappApiUrl, {
      headers: {
        'Authorization': `Bearer ${whatsappCreds.accessToken}`,
      },
    });

    const whatsappTemplates = response.data.data;
    const syncedTemplates = [];

    // Sync each template
    for (const whatsappTemplate of whatsappTemplates) {
      // Check if template already exists in this WABA/language.
      let template = await Template.findOne({
        $or: [
          ...(whatsappTemplate.id ? [{ whatsappTemplateId: whatsappTemplate.id }] : []),
          {
            clientId: id,
            whatsappBusinessAccountId,
            name: whatsappTemplate.name,
            language: whatsappTemplate.language,
          },
        ],
      });

      // Extract components
      const bodyComponent = whatsappTemplate.components?.find(c => c.type === 'BODY');
      const headerComponent = whatsappTemplate.components?.find(c => c.type === 'HEADER');
      const footerComponent = whatsappTemplate.components?.find(c => c.type === 'FOOTER');
      const buttonsComponent = whatsappTemplate.components?.find(c => c.type === 'BUTTONS');

      const templateData = {
        name: whatsappTemplate.name,
        category: whatsappTemplate.category,
        language: whatsappTemplate.language,
        status: whatsappTemplate.status,
        whatsappTemplateId: whatsappTemplate.id,
        whatsappBusinessAccountId,
        clientId: id,
        content: {
          body: bodyComponent?.text || '',
          footer: footerComponent?.text || '',
          buttons: buttonsComponent?.buttons || [],
          header: '',
        },
      };

      // Add header if exists - handle both TEXT and MEDIA (IMAGE/VIDEO/DOCUMENT) headers
      if (headerComponent) {
        if (headerComponent.format === 'TEXT') {
          // Text header - store as string
          templateData.content.header = headerComponent.text || '';
        } else if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(headerComponent.format)) {
          // Media header - store full object with format and example
          templateData.content.header = {
            format: headerComponent.format,
            example: headerComponent.example || null,
          };
        } else {
          // Fallback for any other format
          templateData.content.header = headerComponent.text || '';
        }
      }

      if (template) {
        // Update existing template
        template = await Template.findByIdAndUpdate(
          template._id,
          templateData,
          { new: true, runValidators: true }
        );
      } else {
        // Create new template
        template = await Template.create(templateData);
      }

      syncedTemplates.push(template);
    }

    logger.info(`Synced ${syncedTemplates.length} templates for client ${client.name}`);

    res.status(200).json({
      success: true,
      message: `Successfully synced ${syncedTemplates.length} templates`,
      data: syncedTemplates,
    });
  } catch (error) {
    logger.error(`Sync templates error: ${error.message}`);
    
    if (error.response) {
      return res.status(error.response.status).json({
        success: false,
        message: 'Failed to sync templates from WhatsApp',
        error: error.response.data,
      });
    }
    
    next(error);
  }
};

// @desc    Get template statistics
// @route   GET /api/v1/templates/:id/stats
// @access  Private
export const getTemplateStats = async (req, res, next) => {
  try {
    const template = await Template.findById(req.params.id);

    if (!template) {
      return res.status(404).json({
        success: false,
        message: 'Template not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin') {
      const client = await Client.findById(template.clientId);
      if (client.userId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to access this template',
        });
      }
    }

    const stats = {
      usageCount: template.usageCount,
      lastUsed: template.lastUsed,
      status: template.status,
      createdAt: template.createdAt,
      updatedAt: template.updatedAt,
    };

    res.status(200).json({
      success: true,
      data: stats,
    });
  } catch (error) {
    logger.error(`Get template stats error: ${error.message}`);
    next(error);
  }
};

// @desc    Create template directly on WhatsApp Business API
// @route   POST /api/v1/templates/create-whatsapp
// @access  Private
export const createTemplateOnWhatsApp = async (req, res, next) => {
  try {
    const {
      name,
      category,
      language,
      components,
      clientId,
      whatsappBusinessAccountId,
    } = req.body;

    // Verify client exists and user has access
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
        message: 'Not authorized to create template for this client',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client. Please connect first.',
      });
    }

    // Get WhatsApp credentials
    const whatsappCreds = client.getDecryptedWhatsAppCredentials();
    const targetBusinessAccountId =
      whatsappBusinessAccountId || whatsappCreds.businessAccountId;

    // Prepare WhatsApp API request
    const whatsappPayload = {
      name,
      category,
      language,
      components,
    };

    // Create template on WhatsApp Business API
    const whatsappApiUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${targetBusinessAccountId}/message_templates`;
    
    const response = await axios.post(whatsappApiUrl, whatsappPayload, {
      headers: {
        'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    // Parse components to extract content for local storage
    const content = {};
    const variables = [];

    components.forEach(comp => {
      if (comp.type === 'HEADER') {
        content.header = {
          format: comp.format,
          text: comp.text,
        };
      } else if (comp.type === 'BODY') {
        content.body = comp.text;
        // Extract variables from body text
        const matches = comp.text.match(/\{\{(\d+)\}\}/g);
        if (matches && comp.example && comp.example.body_text) {
          comp.example.body_text[0].forEach((example, index) => {
            variables.push({
              name: `variable_${index + 1}`,
              example: example,
            });
          });
        }
      } else if (comp.type === 'FOOTER') {
        content.footer = comp.text;
      } else if (comp.type === 'BUTTONS') {
        content.buttons = comp.buttons;
      }
    });

    // Save template to local database
    const template = await Template.create({
      name,
      category,
      language,
      content,
      variables,
      clientId,
      whatsappTemplateId: response.data.id,
      whatsappBusinessAccountId: targetBusinessAccountId,
      status: response.data.status || 'PENDING',
    });

    logger.info(`Template created on WhatsApp: ${template.name}, ID: ${response.data.id}`);
    await createNotification({
      clientId,
      type: 'template',
      action: 'created',
      title: `Template created on WhatsApp: ${template.name}`,
      description: `Current status: ${template.status}.`,
      link: `/admin/templates/${template._id}`,
      metadata: { templateId: template._id, whatsappTemplateId: template.whatsappTemplateId, status: template.status },
    });

    res.status(201).json({
      success: true,
      message: 'Template created on WhatsApp successfully',
      data: template,
      whatsappResponse: response.data,
    });
  } catch (error) {
    logger.error(`Create template on WhatsApp error: ${error.message}`);
    
    if (error.response) {
      return res.status(error.response.status).json({
        success: false,
        message: 'Failed to create template on WhatsApp',
        error: error.response.data,
      });
    }
    
    next(error);
  }
};

// @desc    Get template status from WhatsApp
// @route   GET /api/v1/templates/:id/whatsapp-status
// @access  Private
export const getTemplateStatusFromWhatsApp = async (req, res, next) => {
  try {
    const { accessToken } = req.query;
    const template = await Template.findById(req.params.id);

    if (!template) {
      return res.status(404).json({
        success: false,
        message: 'Template not found',
      });
    }

    if (!template.whatsappTemplateId) {
      return res.status(400).json({
        success: false,
        message: 'Template has not been submitted to WhatsApp yet',
      });
    }

    const client = await Client.findById(template.clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin') {
      if (client.userId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to access this template',
        });
      }
    }

    // Get status from WhatsApp
    const whatsappApiUrl = `https://graph.facebook.com/v18.0/${template.whatsappTemplateId}?fields=status,quality_score,rejected_reason`;
    
    const response = await axios.get(whatsappApiUrl, {
      headers: {
        'Authorization': `Bearer ${accessToken || client.getDecryptedWhatsAppCredentials().accessToken}`,
      },
    });

    // Update local template status
    if (response.data.status && response.data.status !== template.status) {
      template.status = response.data.status;
      if (response.data.rejected_reason) {
        template.rejectionReason = response.data.rejected_reason;
      }
      await template.save();
    }

    res.status(200).json({
      success: true,
      data: {
        localStatus: template.status,
        whatsappStatus: response.data,
      },
    });
  } catch (error) {
    logger.error(`Get template status from WhatsApp error: ${error.message}`);
    
    if (error.response) {
      return res.status(error.response.status).json({
        success: false,
        message: 'Failed to get template status from WhatsApp',
        error: error.response.data,
      });
    }
    
    next(error);
  }
};

// @desc    Delete template from WhatsApp
// @route   DELETE /api/v1/templates/:id/whatsapp
// @access  Private
export const deleteTemplateFromWhatsApp = async (req, res, next) => {
  try {
    const { accessToken, whatsappBusinessAccountId } = req.body;
    const template = await Template.findById(req.params.id);

    if (!template) {
      return res.status(404).json({
        success: false,
        message: 'Template not found',
      });
    }

    const client = await Client.findById(template.clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin') {
      if (client.userId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to delete this template',
        });
      }
    }

    if (!template.whatsappTemplateId) {
      return res.status(400).json({
        success: false,
        message: 'Template has not been submitted to WhatsApp yet',
      });
    }

    // Delete from WhatsApp
    const whatsappCreds = client.getDecryptedWhatsAppCredentials();
    const targetBusinessAccountId =
      whatsappBusinessAccountId ||
      template.whatsappBusinessAccountId ||
      whatsappCreds.businessAccountId;
    const whatsappApiUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion || 'v18.0'}/${targetBusinessAccountId}/message_templates?name=${template.name}`;
    
    await axios.delete(whatsappApiUrl, {
      headers: {
        'Authorization': `Bearer ${accessToken || whatsappCreds.accessToken}`,
      },
    });

    // Delete from local database
    await template.deleteOne();

    logger.info(`Template deleted from WhatsApp: ${template.name}`);
    await createNotification({
      clientId: template.clientId,
      type: 'template',
      action: 'deleted',
      title: `Template deleted from WhatsApp: ${template.name}`,
      description: 'Template was deleted from WhatsApp and local database.',
      link: '/admin/templates',
      metadata: { templateId: template._id, whatsappTemplateId: template.whatsappTemplateId },
    });

    res.status(200).json({
      success: true,
      message: 'Template deleted from WhatsApp and local database',
    });
  } catch (error) {
    logger.error(`Delete template from WhatsApp error: ${error.message}`);
    
    if (error.response) {
      return res.status(error.response.status).json({
        success: false,
        message: 'Failed to delete template from WhatsApp',
        error: error.response.data,
      });
    }
    
    next(error);
  }
};

export default {
  getTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  getTemplatesByClient,
  submitTemplateForApproval,
  syncTemplatesFromWhatsApp,
  getTemplateStats,
  createTemplateOnWhatsApp,
  getTemplateStatusFromWhatsApp,
  deleteTemplateFromWhatsApp,
};
