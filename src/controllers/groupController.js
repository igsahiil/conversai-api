import Group from '../models/Group.js';
import GroupMembership from '../models/GroupMembership.js';
import Contact from '../models/Contact.js';
import Client from '../models/Client.js';
import Campaign from '../models/Campaign.js';
import logger from '../utils/logger.js';
import axios from 'axios';

// @desc    Get all groups for a client
// @route   GET /api/v1/groups?clientId=xxx
// @access  Private
export const getGroups = async (req, res, next) => {
  try {
    const { clientId, type, search, isActive } = req.query;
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
    // Build query
    const query = { clientId };

    if (type) {
      query.type = type;
    }

    if (isActive !== undefined) {
      query.isActive = isActive === 'true';
    }

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
      ];
    }

    const groups = await Group.find(query)
      .sort({ name: 1 })
      .skip(skip)
      .limit(limit)
      .populate('metadata.createdBy', 'name email')
      .populate('metadata.lastModifiedBy', 'name email');

    const total = await Group.countDocuments(query);

    res.status(200).json({
      success: true,
      count: groups.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: groups,
    });
  } catch (error) {
    logger.error(`Get groups error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single group
// @route   GET /api/v1/groups/:id
// @access  Private
export const getGroup = async (req, res, next) => {
  try {
    const group = await Group.findById(req.params.id)
      .populate('metadata.createdBy', 'name email')
      .populate('metadata.lastModifiedBy', 'name email');

    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this group',
      });
    }

    res.status(200).json({
      success: true,
      data: group,
    });
  } catch (error) {
    logger.error(`Get group error: ${error.message}`);
    next(error);
  }
};

// @desc    Create group
// @route   POST /api/v1/groups
// @access  Private
export const createGroup = async (req, res, next) => {
  try {
    const {
      clientId,
      name,
      description,
      color,
      icon,
      type,
      criteria,
      permissions,
      settings,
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
        message: 'Not authorized to create groups for this client',
      });
    }

    // Check if group name already exists for this client
    const existingGroup = await Group.findOne({ clientId, name });
    if (existingGroup) {
      return res.status(400).json({
        success: false,
        message: 'Group with this name already exists',
      });
    }

    const groupData = {
      clientId,
      name,
      description,
      color,
      icon,
      type: type || 'manual',
      criteria,
      permissions,
      settings,
      metadata: {
        createdBy: req.user._id,
      },
    };

    const group = await Group.create(groupData);

    // If it's a dynamic group, apply criteria immediately
    if (group.type === 'dynamic' && group.criteria) {
      await group.applyDynamicCriteria();
    }

    logger.info(`Group created: ${name} for client ${client.name}`);

    res.status(201).json({
      success: true,
      message: 'Group created successfully',
      data: group,
    });
  } catch (error) {
    logger.error(`Create group error: ${error.message}`);
    next(error);
  }
};

// @desc    Update group
// @route   PUT /api/v1/groups/:id
// @access  Private
export const updateGroup = async (req, res, next) => {
  try {
    const {
      name,
      description,
      color,
      icon,
      isActive,
      permissions,
      settings,
      criteria,
    } = req.body;

    const group = await Group.findById(req.params.id);

    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this group',
      });
    }

    // Check if group name already exists (if name is being changed)
    if (name && name !== group.name) {
      const existingGroup = await Group.findOne({
        clientId: group.clientId,
        name,
        _id: { $ne: group._id },
      });
      if (existingGroup) {
        return res.status(400).json({
          success: false,
          message: 'Group with this name already exists',
        });
      }
    }

    // Update fields
    if (name !== undefined) group.name = name;
    if (description !== undefined) group.description = description;
    if (color !== undefined) group.color = color;
    if (icon !== undefined) group.icon = icon;
    if (isActive !== undefined) group.isActive = isActive;
    if (permissions !== undefined) group.permissions = permissions;
    if (settings !== undefined) group.settings = settings;
    if (criteria !== undefined) group.criteria = criteria;

    group.metadata.lastModifiedBy = req.user._id;
    await group.save();

    // If it's a dynamic group and criteria changed, reapply criteria
    if (group.type === 'dynamic' && criteria && criteria !== group.criteria) {
      await group.applyDynamicCriteria();
    }

    logger.info(`Group updated: ${group.name}`);

    res.status(200).json({
      success: true,
      message: 'Group updated successfully',
      data: group,
    });
  } catch (error) {
    logger.error(`Update group error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete group
// @route   DELETE /api/v1/groups/:id
// @access  Private
export const deleteGroup = async (req, res, next) => {
  try {
    const group = await Group.findById(req.params.id);

    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this group',
      });
    }

    // Delete all group memberships
    await GroupMembership.deleteMany({ groupId: group._id });

    // Delete the group
    await group.deleteOne();

    logger.info(`Group deleted: ${group.name}`);

    res.status(200).json({
      success: true,
      message: 'Group deleted successfully',
    });
  } catch (error) {
    logger.error(`Delete group error: ${error.message}`);
    next(error);
  }
};

// @desc    Get contacts in a group
// @route   GET /api/v1/groups/:id/contacts
// @access  Private
export const getGroupContacts = async (req, res, next) => {
  try {
    const { page = 1, limit = 50, search, status, phoneNumberId } = req.query;

    const group = await Group.findById(req.params.id);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this group',
      });
    }

    const result = await group.getContacts({
      page: parseInt(page),
      limit: parseInt(limit),
      search,
      status,
      phoneNumberId,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    logger.error(`Get group contacts error: ${error.message}`);
    next(error);
  }
};

// @desc    Add contact to group
// @route   POST /api/v1/groups/:id/contacts
// @access  Private
export const addContactToGroup = async (req, res, next) => {
  try {
    const { contactId, notes } = req.body;

    const group = await Group.findById(req.params.id);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this group',
      });
    }

    // Check if contact exists and belongs to the same client
    const contact = await Contact.findById(contactId);
    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    if (contact.clientId.toString() !== group.clientId.toString()) {
      return res.status(400).json({
        success: false,
        message: 'Contact does not belong to this client',
      });
    }

    // Check if contact is already in group
    const isAlreadyInGroup = await group.hasContact(contactId);
    if (isAlreadyInGroup) {
      return res.status(400).json({
        success: false,
        message: 'Contact is already in this group',
      });
    }

    // Add contact to group
    const membership = await GroupMembership.create({
      groupId: group._id,
      contactId,
      addedBy: req.user._id,
      notes,
    });

    // Update group contact count
    group.contactCount += 1;
    await group.save();

    logger.info(`Contact ${contact.phoneNumber} added to group ${group.name}`);

    res.status(201).json({
      success: true,
      message: 'Contact added to group successfully',
      data: membership,
    });
  } catch (error) {
    logger.error(`Add contact to group error: ${error.message}`);
    next(error);
  }
};

// @desc    Remove contact from group
// @route   DELETE /api/v1/groups/:id/contacts/:contactId
// @access  Private
export const removeContactFromGroup = async (req, res, next) => {
  try {
    const { contactId } = req.params;

    const group = await Group.findById(req.params.id);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this group',
      });
    }

    // Remove contact from group
    const removed = await group.removeContact(contactId);

    if (!removed) {
      return res.status(404).json({
        success: false,
        message: 'Contact is not in this group',
      });
    }

    // Update the membership record
    await GroupMembership.updateOne(
      { groupId: group._id, contactId },
      { 
        isActive: false,
        'metadata.lastModifiedAt': new Date(),
        'metadata.lastModifiedBy': req.user._id,
      }
    );

    logger.info(`Contact removed from group ${group.name}`);

    res.status(200).json({
      success: true,
      message: 'Contact removed from group successfully',
    });
  } catch (error) {
    logger.error(`Remove contact from group error: ${error.message}`);
    next(error);
  }
};

// @desc    Bulk add contacts to group
// @route   POST /api/v1/groups/:id/contacts/bulk
// @access  Private
export const bulkAddContactsToGroup = async (req, res, next) => {
  try {
    const { contactIds } = req.body;

    if (!contactIds || !Array.isArray(contactIds) || contactIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'contactIds array is required',
      });
    }

    const group = await Group.findById(req.params.id);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this group',
      });
    }

    // Verify all contacts belong to the same client
    const contacts = await Contact.find({
      _id: { $in: contactIds },
      clientId: group.clientId,
      ...(req.body.phoneNumberId ? { phoneNumberId: req.body.phoneNumberId } : {}),
    });

    if (contacts.length !== contactIds.length) {
      return res.status(400).json({
        success: false,
        message: 'Some contacts do not belong to this client',
      });
    }

    // Bulk add contacts
    const result = await GroupMembership.bulkAddToGroup(
      group._id,
      contactIds,
      req.user._id,
      'manual'
    );

    // Update group contact count
    group.contactCount += result.added;
    await group.save();

    logger.info(`Bulk added ${result.added} contacts to group ${group.name}`);

    res.status(200).json({
      success: true,
      message: `${result.added} contacts added to group successfully`,
      data: result,
    });
  } catch (error) {
    logger.error(`Bulk add contacts to group error: ${error.message}`);
    next(error);
  }
};

// @desc    Bulk remove contacts from group
// @route   DELETE /api/v1/groups/:id/contacts/bulk
// @access  Private
export const bulkRemoveContactsFromGroup = async (req, res, next) => {
  try {
    const { contactIds } = req.body;

    if (!contactIds || !Array.isArray(contactIds) || contactIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'contactIds array is required',
      });
    }

    const group = await Group.findById(req.params.id);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this group',
      });
    }

    // Bulk remove contacts
    const result = await GroupMembership.bulkRemoveFromGroup(
      group._id,
      contactIds,
      req.user._id
    );

    // Update group contact count
    group.contactCount = Math.max(0, group.contactCount - result.removed);
    await group.save();

    logger.info(`Bulk removed ${result.removed} contacts from group ${group.name}`);

    res.status(200).json({
      success: true,
      message: `${result.removed} contacts removed from group successfully`,
      data: result,
    });
  } catch (error) {
    logger.error(`Bulk remove contacts from group error: ${error.message}`);
    next(error);
  }
};

// @desc    Get groups for a contact
// @route   GET /api/v1/contacts/:contactId/groups
// @access  Private
export const getContactGroups = async (req, res, next) => {
  try {
    const { contactId } = req.params;

    const contact = await Contact.findById(contactId);
    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    // Check authorization
    const client = await Client.findById(contact.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this contact',
      });
    }

    const memberships = await GroupMembership.findContactGroups(contactId);

    res.status(200).json({
      success: true,
      data: memberships,
    });
  } catch (error) {
    logger.error(`Get contact groups error: ${error.message}`);
    next(error);
  }
};

// @desc    Update group statistics
// @route   POST /api/v1/groups/:id/update-stats
// @access  Private
export const updateGroupStats = async (req, res, next) => {
  try {
    const group = await Group.findById(req.params.id);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this group',
      });
    }

    await group.updateStats();

    res.status(200).json({
      success: true,
      message: 'Group statistics updated successfully',
      data: group.stats,
    });
  } catch (error) {
    logger.error(`Update group stats error: ${error.message}`);
    next(error);
  }
};

// @desc    Apply dynamic criteria to group
// @route   POST /api/v1/groups/:id/apply-criteria
// @access  Private
export const applyGroupCriteria = async (req, res, next) => {
  try {
    const group = await Group.findById(req.params.id);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    if (group.type !== 'dynamic') {
      return res.status(400).json({
        success: false,
        message: 'Group is not dynamic',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this group',
      });
    }

    await group.applyDynamicCriteria();

    res.status(200).json({
      success: true,
      message: 'Dynamic criteria applied successfully',
      data: {
        contactCount: group.contactCount,
        lastAutoUpdate: group.settings.lastAutoUpdate,
      },
    });
  } catch (error) {
    logger.error(`Apply group criteria error: ${error.message}`);
    next(error);
  }
};

// @desc    Get group statistics
// @route   GET /api/v1/groups/stats?clientId=xxx
// @access  Private
export const getGroupStats = async (req, res, next) => {
  try {
    const { clientId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const stats = await Group.getGroupStats(clientId);

    res.status(200).json({
      success: true,
      data: stats,
    });
  } catch (error) {
    logger.error(`Get group stats error: ${error.message}`);
    next(error);
  }
};

// @desc    Send template message to group contacts
// @route   POST /api/v1/groups/:id/send-template
// @access  Private
export const sendTemplateToGroup = async (req, res, next) => {
  try {
    const { templateName, language, components, variables, variableMappings, deliverySettings, phoneNumberId } = req.body;
    const groupId = req.params.id;
    // Validate required fields
    if (!templateName) {
      return res.status(400).json({
        success: false,
        message: 'templateName is required',
      });
    }

    logger.info(`Sending template "${templateName}" to group ${groupId}`);

    const group = await Group.findById(groupId);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to send messages to this group',
      });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp not connected for this client',
      });
    }

    // Get group contacts
    const groupContacts = await group.getContacts();
    if (groupContacts.contacts.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No contacts found in this group',
      });
    }

    // Create campaign
    const campaign = await Campaign.create({
      clientId: group.clientId,
      name: `Template Campaign: ${templateName} to ${group.name}`,
      description: `Sending template "${templateName}" to ${groupContacts.contacts.length} contacts in group "${group.name}"`,
      type: 'template',
      phoneNumberId,
      targetType: 'groups',
      targetGroups: [groupId],
      template: {
        templateName,
        language: language || 'en_US',
        components: components || [],
        variables: variables || [],
        variableMappings: variableMappings || {},
      },
      deliverySettings: {
        batchSize: deliverySettings?.batchSize || 50,
        batchInterval: deliverySettings?.batchInterval || 1000,
        rateLimitPerMinute: deliverySettings?.rateLimitPerMinute || 1000,
        sendOnlyOptIn: deliverySettings?.sendOnlyOptIn || false,
        excludeVIP: deliverySettings?.excludeVIP || false,
        excludeRecent: deliverySettings?.excludeRecent || false,
        excludeRecentHours: deliverySettings?.excludeRecentHours || 24,
      },
      metadata: {
        createdBy: req.user._id,
        tags: ['group-message', 'template'],
      },
    });

    // Start campaign immediately
    const recipients = await campaign.startCampaign();

    logger.info(`Template campaign started: ${campaign.name} for ${recipients.length} contacts`);

    res.status(202).json({
      success: true,
      message: 'Template message campaign started successfully',
      data: {
        campaignId: campaign._id,
        campaignName: campaign.name,
        totalRecipients: recipients.length,
        status: campaign.status,
        estimatedCompletion: new Date(Date.now() + (recipients.length * campaign.deliverySettings.batchInterval)),
      },
    });
  } catch (error) {
    logger.error(`Send template to group error: ${error.message}`);
    next(error);
  }
};

// @desc    Send text message to group contacts
// @route   POST /api/v1/groups/:id/send-text
// @access  Private
export const sendTextToGroup = async (req, res, next) => {
  try {
    const { content, previewUrl, deliverySettings, phoneNumberId } = req.body;
    const groupId = req.params.id;

    if (!content?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'content is required',
      });
    }

    const group = await Group.findById(groupId);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to send messages to this group',
      });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp not connected for this client',
      });
    }

    // Get group contacts
    const groupContacts = await group.getContacts();
    if (groupContacts.contacts.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No contacts found in this group',
      });
    }

    // Create campaign
    const campaign = await Campaign.create({
      clientId: group.clientId,
      name: `Text Campaign to ${group.name}`,
      description: `Sending text message to ${groupContacts.contacts.length} contacts in group "${group.name}"`,
      type: 'text',
      phoneNumberId,
      targetType: 'groups',
      targetGroups: [groupId],
      textMessage: {
        content,
        previewUrl: previewUrl || false,
      },
      deliverySettings: {
        batchSize: deliverySettings?.batchSize || 50,
        batchInterval: deliverySettings?.batchInterval || 1000,
        rateLimitPerMinute: deliverySettings?.rateLimitPerMinute || 1000,
        sendOnlyOptIn: deliverySettings?.sendOnlyOptIn !== false,
        excludeVIP: deliverySettings?.excludeVIP || false,
        excludeRecent: deliverySettings?.excludeRecent || false,
        excludeRecentHours: deliverySettings?.excludeRecentHours || 24,
      },
      metadata: {
        createdBy: req.user._id,
        tags: ['group-message', 'text'],
      },
    });

    // Start campaign immediately
    const recipients = await campaign.startCampaign();

    logger.info(`Text campaign started: ${campaign.name} for ${recipients.length} contacts`);

    res.status(202).json({
      success: true,
      message: 'Text message campaign started successfully',
      data: {
        campaignId: campaign._id,
        campaignName: campaign.name,
        totalRecipients: recipients.length,
        status: campaign.status,
        estimatedCompletion: new Date(Date.now() + (recipients.length * campaign.deliverySettings.batchInterval)),
      },
    });
  } catch (error) {
    logger.error(`Send text to group error: ${error.message}`);
    next(error);
  }
};

// @desc    Send media message to group contacts
// @route   POST /api/v1/groups/:id/send-media
// @access  Private
export const sendMediaToGroup = async (req, res, next) => {
  try {
    const { mediaType, mediaUrl, caption, filename, deliverySettings, phoneNumberId } = req.body;
    const groupId = req.params.id;

    if (!['image', 'document', 'audio', 'video'].includes(mediaType) || !mediaUrl?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'A valid mediaType and mediaUrl are required',
      });
    }

    const group = await Group.findById(groupId);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to send messages to this group',
      });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp not connected for this client',
      });
    }

    // Get group contacts
    const groupContacts = await group.getContacts();
    if (groupContacts.contacts.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No contacts found in this group',
      });
    }

    // Create campaign
    const campaign = await Campaign.create({
      clientId: group.clientId,
      name: `Media Campaign to ${group.name}`,
      description: `Sending ${mediaType} message to ${groupContacts.contacts.length} contacts in group "${group.name}"`,
      type: 'media',
      phoneNumberId,
      targetType: 'groups',
      targetGroups: [groupId],
      mediaMessage: {
        mediaType,
        mediaUrl,
        caption: caption || '',
        filename: filename || '',
      },
      deliverySettings: {
        batchSize: deliverySettings?.batchSize || 25, // Lower batch size for media
        batchInterval: deliverySettings?.batchInterval || 2000, // Longer interval for media
        rateLimitPerMinute: deliverySettings?.rateLimitPerMinute || 500,
        sendOnlyOptIn: deliverySettings?.sendOnlyOptIn !== false,
        excludeVIP: deliverySettings?.excludeVIP || false,
        excludeRecent: deliverySettings?.excludeRecent || false,
        excludeRecentHours: deliverySettings?.excludeRecentHours || 24,
      },
      metadata: {
        createdBy: req.user._id,
        tags: ['group-message', 'media'],
      },
    });

    // Start campaign immediately
    const recipients = await campaign.startCampaign();

    logger.info(`Media campaign started: ${campaign.name} for ${recipients.length} contacts`);

    res.status(202).json({
      success: true,
      message: 'Media message campaign started successfully',
      data: {
        campaignId: campaign._id,
        campaignName: campaign.name,
        totalRecipients: recipients.length,
        status: campaign.status,
        estimatedCompletion: new Date(Date.now() + (recipients.length * campaign.deliverySettings.batchInterval)),
      },
    });
  } catch (error) {
    logger.error(`Send media to group error: ${error.message}`);
    next(error);
  }
};

// @desc    Preview group message before sending
// @route   POST /api/v1/groups/:id/preview-message
// @access  Private
export const previewGroupMessage = async (req, res, next) => {
  try {
    const { messageType, templateName, language, components, content, mediaType, mediaUrl, caption } = req.body;
    const groupId = req.params.id;

    const group = await Group.findById(groupId);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this group',
      });
    }

    // Get group contacts
    const groupContacts = await group.getContacts();
    
    // Apply delivery filters
    let filteredContacts = groupContacts.contacts;
    
    if (req.body.sendOnlyOptIn) {
      filteredContacts = filteredContacts.filter(contact => 
        contact.marketingOptIn?.status === 'opted_in'
      );
    }

    if (req.body.excludeVIP) {
      filteredContacts = filteredContacts.filter(contact => !contact.isVIP);
    }

    if (req.body.excludeRecent) {
      const cutoffDate = new Date(Date.now() - (req.body.excludeRecentHours || 24) * 60 * 60 * 1000);
      filteredContacts = filteredContacts.filter(contact => 
        !contact.lastMessageAt || contact.lastMessageAt < cutoffDate
      );
    }

    // Calculate estimated cost and time
    const batchSize = req.body.batchSize || 50;
    const batchInterval = req.body.batchInterval || 1000;
    const estimatedTime = Math.ceil(filteredContacts.length / batchSize) * batchInterval;

    // Create preview message content
    let messagePreview = '';
    switch (messageType) {
      case 'template':
        messagePreview = `Template: ${templateName}`;
        break;
      case 'text':
        messagePreview = content?.substring(0, 100) + (content?.length > 100 ? '...' : '');
        break;
      case 'media':
        messagePreview = `${mediaType}: ${caption || 'Media file'}`;
        break;
    }

    res.status(200).json({
      success: true,
      message: 'Message preview generated successfully',
      data: {
        group: {
          id: group._id,
          name: group.name,
          totalContacts: groupContacts.total,
        },
        message: {
          type: messageType,
          preview: messagePreview,
          templateName,
          content: content?.substring(0, 200),
          mediaType,
          caption,
        },
        targeting: {
          totalContacts: groupContacts.total,
          filteredContacts: filteredContacts.length,
          excludedContacts: groupContacts.total - filteredContacts.length,
          exclusionReasons: {
            optOut: groupContacts.contacts.filter(c => c.marketingOptIn?.status !== 'opted_in').length,
            vip: groupContacts.contacts.filter(c => c.isVIP).length,
            recent: groupContacts.contacts.filter(c => 
              c.lastMessageAt && c.lastMessageAt > new Date(Date.now() - 24 * 60 * 60 * 1000)
            ).length,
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
    logger.error(`Preview group message error: ${error.message}`);
    next(error);
  }
};

// @desc    Get group campaigns
// @route   GET /api/v1/groups/:id/campaigns
// @access  Private
export const getGroupCampaigns = async (req, res, next) => {
  try {
    const { page = 1, limit = 20, status, phoneNumberId } = req.query;
    const groupId = req.params.id;

    const group = await Group.findById(groupId);
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group not found',
      });
    }

    // Check authorization
    const client = await Client.findById(group.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this group',
      });
    }

    // Build query
    const query = {
      clientId: group.clientId,
      targetType: 'groups',
      targetGroups: groupId,
    };

    if (status) {
      query.status = status;
    }

    if (phoneNumberId) {
      query.phoneNumberId = phoneNumberId;
    }

    const skip = (page - 1) * limit;

    const campaigns = await Campaign.find(query)
      .populate('metadata.createdBy', 'name email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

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
    logger.error(`Get group campaigns error: ${error.message}`);
    next(error);
  }
};

export default {
  getGroups,
  getGroup,
  createGroup,
  updateGroup,
  deleteGroup,
  getGroupContacts,
  addContactToGroup,
  removeContactFromGroup,
  bulkAddContactsToGroup,
  bulkRemoveContactsFromGroup,
  getContactGroups,
  updateGroupStats,
  applyGroupCriteria,
  getGroupStats,
  sendTemplateToGroup,
  sendTextToGroup,
  sendMediaToGroup,
  previewGroupMessage,
  getGroupCampaigns,
};
