import mongoose from 'mongoose';
import logger from '../utils/logger.js';
import axios from 'axios';
import { resolveWhatsAppCredentials } from '../utils/whatsappCredentials.js';

const campaignSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    type: {
      type: String,
      enum: ['template', 'text', 'media'],
      required: true,
    },
    phoneNumberId: String,
    // Targeting
    targetType: {
      type: String,
      enum: ['groups', 'contacts', 'segments', 'all', 'channels'],
      required: true,
    },
    targetGroups: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Group',
    }],
    targetContacts: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact',
    }],
    targetSegments: [String],
    targetChannels: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Channel',
    }],
    // Message content
    template: {
      templateName: String,
      language: {
        type: String,
        default: 'en_US',
      },
      components: [mongoose.Schema.Types.Mixed],
      variables: [mongoose.Schema.Types.Mixed],
      variableMappings: {
        type: Map,
        of: new mongoose.Schema({
          type: {
            type: String,
            enum: ['contact_field', 'static_text', 'url', 'date', 'media'],
          },
          value: String,
          fallback: String,
        }),
        default: {},
      },
    },
    textMessage: {
      content: String,
      previewUrl: String,
    },
    mediaMessage: {
      mediaType: {
        type: String,
        enum: ['image', 'document', 'audio', 'video'],
      },
      mediaUrl: String,
      caption: String,
      filename: String,
    },
    // Scheduling
    scheduleType: {
      type: String,
      enum: ['immediate', 'scheduled', 'recurring'],
      default: 'immediate',
    },
    scheduledAt: Date,
    timezone: {
      type: String,
      default: 'UTC',
    },
    recurringSettings: {
      frequency: {
        type: String,
        enum: ['daily', 'weekly', 'monthly'],
      },
      interval: {
        type: Number,
        default: 1, // Every X days/weeks/months
      },
      endDate: Date,
      daysOfWeek: [Number], // 0-6 (Sunday-Saturday)
      dayOfMonth: Number, // 1-31
    },
    // Status and tracking
    status: {
      type: String,
      enum: ['draft', 'scheduled', 'running', 'completed', 'paused', 'cancelled', 'failed'],
      default: 'draft',
      index: true,
    },
    progress: {
      totalRecipients: {
        type: Number,
        default: 0,
      },
      sentCount: {
        type: Number,
        default: 0,
      },
      deliveredCount: {
        type: Number,
        default: 0,
      },
      readCount: {
        type: Number,
        default: 0,
      },
      failedCount: {
        type: Number,
        default: 0,
      },
      optOutCount: {
        type: Number,
        default: 0,
      },
    },
    // Delivery settings
    deliverySettings: {
      batchSize: {
        type: Number,
        default: 50,
        min: 1,
        max: 1000,
      },
      batchInterval: {
        type: Number,
        default: 1000, // milliseconds between batches
        min: 100,
        max: 60000,
      },
      rateLimitPerMinute: {
        type: Number,
        default: 1000,
        min: 1,
        max: 10000,
      },
      sendOnlyOptIn: {
        type: Boolean,
        default: false,
      },
      excludeVIP: {
        type: Boolean,
        default: false,
      },
      excludeRecent: {
        type: Boolean,
        default: false,
      },
      excludeRecentHours: {
        type: Number,
        default: 24,
      },
    },
    // Results and analytics
    results: {
      startedAt: Date,
      completedAt: Date,
      totalCost: {
        type: Number,
        default: 0,
      },
      averageDeliveryTime: Number,
      clickRate: {
        type: Number,
        default: 0,
      },
      conversionRate: {
        type: Number,
        default: 0,
      },
      revenue: {
        type: Number,
        default: 0,
      },
    },
    // Metadata
    metadata: {
      createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
      },
      lastModifiedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
      tags: [String],
      notes: String,
      testMode: {
        type: Boolean,
        default: false,
      },
      testContacts: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Contact',
      }],
    },
    // Error handling
    campaignErrors: [{
      type: {
        type: String,
        enum: ['validation', 'api', 'rate_limit', 'template', 'contact', 'general'],
      },
      message: String,
      contactId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Contact',
      },
      timestamp: {
        type: Date,
        default: Date.now,
      },
      resolved: {
        type: Boolean,
        default: false,
      },
    }],
  },
  {
    timestamps: true,
  }
);

// Indexes
campaignSchema.index({ clientId: 1, status: 1 });
campaignSchema.index({ clientId: 1, createdAt: -1 });
campaignSchema.index({ scheduledAt: 1, status: 1 });
campaignSchema.index({ 'metadata.createdBy': 1 });

// Methods
campaignSchema.methods.calculateRecipients = async function () {
  const Contact = mongoose.model('Contact');
  const GroupMembership = mongoose.model('GroupMembership');
  const Channel = mongoose.model('Channel');
  
  let contactIds = new Set();
  let channels = [];
  logger.info(`Calculating recipients for campaign ${this._id}, targetType: ${this.targetType}`);

  switch (this.targetType) {
    case 'groups':
      if (this.targetGroups.length > 0) {
        logger.info(`Finding memberships for groups: ${this.targetGroups}`);
        const memberships = await GroupMembership.find({
          groupId: { $in: this.targetGroups },
          isActive: true,
        });
        logger.info(`Found ${memberships.length} active group memberships`);
        contactIds = new Set(memberships.map(m => m.contactId.toString()));
        logger.info(`Contact IDs from memberships: ${Array.from(contactIds).slice(0, 5)}...`);
      } else {
        logger.warn('No target groups specified for campaign');
      }
      break;

    case 'contacts':
      contactIds = new Set(this.targetContacts.map(id => id.toString()));
      break;

    case 'segments':
      const segmentContacts = await Contact.find({
        clientId: this.clientId,
        segments: { $in: this.targetSegments },
      });
      contactIds = new Set(segmentContacts.map(c => c._id.toString()));
      break;

    case 'all':
      const allContacts = await Contact.find({ clientId: this.clientId });
      contactIds = new Set(allContacts.map(c => c._id.toString()));
      break;

    case 'channels':
      if (this.targetChannels.length > 0) {
        channels = await Channel.find({
          _id: { $in: this.targetChannels },
          clientId: this.clientId,
          status: 'active',
        });
        logger.info(`Found ${channels.length} active channels for campaign`);
      } else {
        logger.warn('No target channels specified for campaign');
      }
      break;
  }

  // For channels, return channels instead of contacts
  if (this.targetType === 'channels') {
    return channels;
  }

  logger.info(`Total contact IDs before filtering: ${contactIds.size}`);

  // Apply delivery settings filters
  const contactArray = Array.from(contactIds);
  let query = {
    _id: { $in: contactArray },
    clientId: this.clientId,
    status: 'active',
  };

  if (this.deliverySettings.sendOnlyOptIn) {
    query['marketingOptIn.status'] = 'opted_in';
    logger.info('Applying opt-in filter: marketingOptIn.status = opted_in');
  }

  if (this.deliverySettings.excludeVIP) {
    query.isVIP = { $ne: true };
    logger.info('Applying VIP exclusion filter');
  }

  if (this.deliverySettings.excludeRecent) {
    const cutoffDate = new Date(Date.now() - this.deliverySettings.excludeRecentHours * 60 * 60 * 1000);
    query.lastMessageAt = { $lt: cutoffDate };
    logger.info(`Applying recent exclusion filter: lastMessageAt < ${cutoffDate}`);
  }

  logger.info(`Final query: ${JSON.stringify(query)}`);
  const filteredContacts = await Contact.find(query);
  logger.info(`Contacts after filtering: ${filteredContacts.length}`);
  
  this.progress.totalRecipients = filteredContacts.length;
  await this.save();

  return filteredContacts;
};

campaignSchema.methods.startCampaign = async function () {
  if (this.status !== 'draft' && this.status !== 'scheduled') {
    throw new Error('Campaign can only be started from draft or scheduled status');
  }

  this.status = 'running';
  this.results.startedAt = new Date();
  await this.save();

  // Calculate recipients
  const recipients = await this.calculateRecipients();

  if (recipients.length === 0) {
    this.status = 'failed';
    this.campaignErrors.push({
      type: 'validation',
      message: 'No eligible recipients found for this campaign',
      timestamp: new Date(),
    });
    await this.save();
    throw new Error('No eligible recipients found for this campaign');
  }
  
  // Start sending in background with error handling
  this.sendMessages(recipients).catch(error => {
    logger.error(`Campaign ${this._id} failed to send messages: ${error.message}`);
    this.status = 'failed';
    this.campaignErrors.push({
      type: 'general',
      message: `Campaign execution failed: ${error.message}`,
      timestamp: new Date(),
    });
    this.save();
  });
  
  return recipients;
};

campaignSchema.methods.sendMessages = async function (recipients) {
  const Client = mongoose.model('Client');
  const Message = mongoose.model('Message');
  const Conversation = mongoose.model('Conversation');
  
  logger.info(`Starting message sending for campaign ${this._id} to ${recipients.length} recipients`);
  
  const client = await Client.findById(this.clientId);
  if (!client) {
    logger.error(`Client ${this.clientId} not found for campaign ${this._id}`);
    this.status = 'failed';
    await this.save();
    return;
  }
  
  if (!client.isWhatsAppConnected()) {
    logger.error(`WhatsApp not connected for client ${this.clientId} in campaign ${this._id}`);
    this.status = 'failed';
    await this.save();
    return;
  }

  const whatsappCreds = await resolveWhatsAppCredentials(client, this.phoneNumberId);
  if (!whatsappCreds || !whatsappCreds.accessToken || !whatsappCreds.phoneNumberId) {
    logger.error(`Invalid WhatsApp credentials for client ${this.clientId} in campaign ${this._id}`);
    this.status = 'failed';
    this.campaignErrors.push({
      type: 'api',
      message: 'Invalid WhatsApp credentials',
      timestamp: new Date(),
    });
    await this.save();
    return;
  }
  const batchSize = this.deliverySettings.batchSize;
  const batchInterval = this.deliverySettings.batchInterval;

  // Process in batches
  for (let i = 0; i < recipients.length; i += batchSize) {
    const batch = recipients.slice(i, i + batchSize);
    logger.info(`Processing batch ${Math.floor(i/batchSize) + 1}/${Math.ceil(recipients.length/batchSize)} for campaign ${this._id}`);
    
    for (const recipient of batch) {
      // Read state from the database so pause/cancel requests affect this worker.
      let currentStatus = (await this.constructor.findById(this._id).select('status').lean())?.status;
      while (currentStatus === 'paused') {
        await new Promise(resolve => setTimeout(resolve, 500));
        currentStatus = (await this.constructor.findById(this._id).select('status').lean())?.status;
      }

      if (currentStatus !== 'running') {
        this.status = currentStatus || 'failed';
        logger.info(`Stopping campaign ${this._id} because status is ${this.status}`);
        return;
      }

      let campaignError = null;

      try {
        if (this.targetType === 'channels') {
          // Send to channel
          await this.sendChannelMessage(recipient, whatsappCreds, Message);
          this.progress.sentCount++;
          logger.debug(`Message sent to channel ${recipient.name} for campaign ${this._id}`);
        } else {
          // Send to contact
          const decryptedPhone = recipient.getDecryptedData ? recipient.getDecryptedData().phoneNumber : recipient.phoneNumber;
          
          await this.sendSingleMessage(recipient, whatsappCreds, Message, Conversation);
          this.progress.sentCount++;
          logger.debug(`Message sent to ${decryptedPhone} for campaign ${this._id}`);
        }
      } catch (error) {
        this.progress.failedCount++;
        const recipientName = this.targetType === 'channels' ? recipient.name : 
          (recipient.getDecryptedData ? recipient.getDecryptedData().phoneNumber : recipient.phoneNumber);
        logger.error(`Failed to send message to ${recipientName} in campaign ${this._id}: ${error.message}`);
        campaignError = {
          type: 'api',
          message: error.message,
          contactId: this.targetType === 'channels' ? undefined : recipient._id,
          timestamp: new Date(),
        };
      }

      const progressUpdate = {
        $set: {
          'progress.sentCount': this.progress.sentCount,
          'progress.failedCount': this.progress.failedCount,
        },
      };
      if (campaignError) {
        progressUpdate.$push = { campaignErrors: campaignError };
      }
      await this.constructor.updateOne({ _id: this._id }, progressUpdate);
    }

    // Wait between batches
    if (i + batchSize < recipients.length) {
      logger.debug(`Waiting ${batchInterval}ms before next batch for campaign ${this._id}`);
      await new Promise(resolve => setTimeout(resolve, batchInterval));
    }
  }

  logger.info(`Campaign ${this._id} completed. Sent: ${this.progress.sentCount}, Failed: ${this.progress.failedCount}`);
  
  // Mark as completed only if no control request stopped the worker.
  const finalStatus = (await this.constructor.findById(this._id).select('status').lean())?.status;
  if (finalStatus !== 'running') {
    this.status = finalStatus || 'failed';
    return;
  }

  const completedAt = new Date();
  const completion = await this.constructor.updateOne(
    { _id: this._id, status: 'running' },
    { $set: { status: 'completed', 'results.completedAt': completedAt } }
  );
  if (completion.modifiedCount === 1) {
    this.status = 'completed';
    this.results.completedAt = completedAt;
  }
};

campaignSchema.methods.processTemplateVariables = function (contact, variableMappings = {}, components = []) {
  // Map Facebook preset variable names to the corresponding contact field paths
  const FACEBOOK_PRESET_FIELD_MAP = {
    customer_name: 'name',
    customer_phone: 'phoneNumber',
    customer_email: 'email',
    business_name: 'metadata.businessName',
  };

  let decryptedContact;
  try {
    decryptedContact = typeof contact.getDecryptedData === 'function' 
      ? contact.getDecryptedData() 
      : (typeof contact.toObject === 'function' ? contact.toObject() : contact);
  } catch (err) {
    logger.warn(`Failed to decrypt contact ${contact?._id || 'unknown'} during campaign processing: ${err.message}. Using raw contact fields.`);
    decryptedContact = typeof contact.toObject === 'function' ? contact.toObject() : contact;
  }

  const getNestedValue = (source, path) => {
    if (!source || !path) return '';
    return String(path)
      .split('.')
      .reduce((value, key) => {
        if (value === undefined || value === null) return '';
        return value[key];
      }, source);
  };
  const getFallbackValue = (variableIndex, param) => {
    const variables = this.template?.variables || [];
    const definition = variables.find((variable) => String(variable.name) === String(variableIndex)) ||
      variables[Number(variableIndex) - 1] ||
      {};
    // Do NOT use definition.name as a fallback — it is the variable key (e.g. 'customer_name'), not a real value
    return String(
      param?.text ||
      definition.customValue ||
      definition.example ||
      ''
    ).trim();
  };
  const processedComponents = JSON.parse(JSON.stringify(components)); // Deep copy

  const mappings = typeof variableMappings?.get === 'function'
    ? Object.fromEntries(variableMappings)
    : (variableMappings || {});

  try {
    processedComponents.forEach((component) => {
      const componentType = String(component.type || '').toLowerCase();
      component.type = componentType;

      if (componentType === 'body' && component.parameters) {
        component.parameters = component.parameters.map((param, index) => {
          const variableIndex = param.parameter_name || String(index + 1); // WhatsApp uses 1-based indexing unless named
          let mapping = mappings?.[variableIndex] || {};

          // Fallback to template variable definition presets if mapping is not configured
          if (!mapping.type) {
            // Check if this is a known Facebook preset variable name
            const fbContactField = FACEBOOK_PRESET_FIELD_MAP[variableIndex];
            if (fbContactField) {
              mapping = {
                type: 'contact_field',
                value: fbContactField,
                fallback: ''
              };
            } else {
              const variables = this.template?.variables || [];
              const definition = variables.find((variable) => String(variable.name) === String(variableIndex)) ||
                variables[Number(variableIndex) - 1];

              if (definition) {
                const src = definition.source;
                if (src === 'facebook') {
                  // Use the FB preset map first, then fall back to stored contactField
                  const fieldPath = FACEBOOK_PRESET_FIELD_MAP[definition.name] || definition.contactField || 'name';
                  mapping = {
                    type: 'contact_field',
                    value: fieldPath,
                    fallback: definition.customValue || definition.example || ''
                  };
                } else if (src === 'contact') {
                  mapping = {
                    type: 'contact_field',
                    value: definition.contactField || 'name',
                    fallback: definition.customValue || definition.example || ''
                  };
                } else if (definition.customValue) {
                  mapping = {
                    type: 'static_text',
                    value: definition.customValue,
                    fallback: definition.example || ''
                  };
                }
              }
            }
          }

          let value = getFallbackValue(variableIndex, param);

          switch (mapping.type) {
            case 'contact_field':
              // Get value from contact field
              value = getNestedValue(decryptedContact, mapping.value) || mapping.fallback || value;
              break;

            case 'static_text':
              value = mapping.value || mapping.fallback || value;
              break;

            case 'url':
              value = mapping.value || mapping.fallback || value;
              break;

            case 'date':
              // Format date according to the specified format
              const now = new Date();
              const dateFormat = mapping.value || 'MM/dd/yyyy';
              const dateStr = this.formatDate(now, dateFormat);
              value = dateStr;
              break;

            case 'media':
              value = mapping.value || mapping.fallback || value;
              break;

            default:
              value = mapping.value || mapping.fallback || value;
          }

          return {
            type: 'text',
            ...(param.parameter_name ? { parameter_name: param.parameter_name } : {}),
            text: String(value || getFallbackValue(variableIndex, param)).trim(),
          };
        });
      }
    });
  } catch (error) {
    logger.error(`Error processing template variables: ${error.message}`);
    return components; // Return original components if error
  }

  return processedComponents;
};

campaignSchema.methods.formatDate = function (date, format) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');

  const formatMap = {
    'MM/dd/yyyy': `${month}/${day}/${year}`,
    'dd/MM/yyyy': `${day}/${month}/${year}`,
    'yyyy-MM-dd': `${year}-${month}-${day}`,
    'MMM dd, yyyy': `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]} ${day}, ${year}`,
  };

  return formatMap[format] || formatMap['MM/dd/yyyy'];
};

campaignSchema.methods.sendSingleMessage = async function (contact, whatsappCreds, Message, Conversation) {
  if (!contact || !contact.phoneNumber) {
    throw new Error('Invalid contact or missing phone number');
  }
  
  // Decrypt phone number before sending
  const decryptedPhone = contact.getDecryptedData ? contact.getDecryptedData().phoneNumber : contact.phoneNumber;
  
  logger.debug(`Preparing ${this.type} campaign message for ${decryptedPhone}`);
  
  let payload;
  
  switch (this.type) {
    case 'template':
      // Process template variables with contact data
      const processedComponents = this.processTemplateVariables(
        contact,
        this.template.variableMappings || {},
        this.template.components || []
      );

      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: decryptedPhone,
        type: 'template',
        template: {
          name: this.template.templateName,
          language: {
            code: this.template.language || 'en_US',
          },
          components: processedComponents,
        },
      };
      break;

    case 'text':
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: decryptedPhone,
        type: 'text',
        text: {
          body: this.textMessage.content,
          preview_url: this.textMessage.previewUrl || false,
        },
      };
      break;

    case 'media':
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: decryptedPhone,
        type: this.mediaMessage.mediaType,
        [this.mediaMessage.mediaType]: {
          link: this.mediaMessage.mediaUrl,
          caption: this.mediaMessage.caption,
        },
      };
      break;
  }

  const whatsappApiUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappCreds.phoneNumberId}/messages`;

  let response;
  try {
    response = await axios.post(whatsappApiUrl, payload, {
      headers: {
        'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        'Content-Type': 'application/json',
      },
      timeout: 10000, // 10 second timeout
    });

    if (!response.data || !response.data.messages || !response.data.messages[0]) {
      throw new Error('Invalid response from WhatsApp API');
    }

    logger.debug(`WhatsApp API response for ${decryptedPhone}: ${response.data.messages[0].id}`);
  } catch (error) {
    logger.error(`WhatsApp API error for ${decryptedPhone}: ${JSON.stringify(error.response?.data || error.message)}`);
    throw new Error(`WhatsApp API error: ${error.response?.data?.error?.message || error.message}`);
  }

  // Update contact
  await contact.updateLastMessage();

  // Find or create conversation - check both decrypted and encrypted phone numbers
  let conversation = await Conversation.findOne({
    clientId: this.clientId,
    $or: [
      { customerPhone: decryptedPhone },
      { customerPhone: contact.phoneNumber } // Check with encrypted phone number too
    ]
  });

  if (!conversation) {
    conversation = await Conversation.create({
      clientId: this.clientId,
      phoneNumberId: whatsappCreds.phoneNumberId,
      customerPhone: decryptedPhone,
      lastMessagePreview: this.getMessagePreview(),
      lastMessageTime: new Date(),
    });
  } else {
    // Update existing conversation to use decrypted phone number if it was encrypted
    if (conversation.customerPhone !== decryptedPhone) {
      conversation.customerPhone = decryptedPhone;
    }
    conversation.lastMessagePreview = this.getMessagePreview();
    conversation.lastMessageTime = new Date();
    await conversation.save();
  }

  // Create message record
  const messageDoc = await Message.create({
    from: whatsappCreds.phoneNumberId,
    to: decryptedPhone,
    content: this.getMessageContent(),
    type: this.type,
    status: 'sent',
    direction: 'outbound',
    phoneNumberId: whatsappCreds.phoneNumberId,
    clientId: this.clientId,
    conversationId: conversation._id,
    whatsappMessageId: response.data.messages[0].id,
    sentAt: new Date(),
    campaignId: this._id,
  });

  conversation.lastMessageId = messageDoc._id;
  await conversation.save();

  return messageDoc;
};

campaignSchema.methods.sendChannelMessage = async function (channel, whatsappCreds, Message) {
  if (!channel || !channel.channelId) {
    throw new Error('Invalid channel or missing channel ID');
  }
  
  logger.debug(`Preparing channel message for ${channel.name} using ${this.type}`);
  
  let payload;
  
  switch (this.type) {
    case 'template':
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'channel',
        to: channel.channelId,
        type: 'template',
        template: {
          name: this.template.templateName,
          language: {
            code: this.template.language || 'en_US',
          },
          components: this.template.components || [],
        },
      };
      break;

    case 'text':
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'channel',
        to: channel.channelId,
        type: 'text',
        text: {
          body: this.textMessage.content,
          preview_url: this.textMessage.previewUrl || false,
        },
      };
      break;

    case 'media':
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'channel',
        to: channel.channelId,
        type: this.mediaMessage.mediaType,
        [this.mediaMessage.mediaType]: {
          link: this.mediaMessage.mediaUrl,
          caption: this.mediaMessage.caption,
        },
      };
      break;
  }

  const whatsappApiUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappCreds.phoneNumberId}/messages`;

  let response;
  try {
    response = await axios.post(whatsappApiUrl, payload, {
      headers: {
        'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        'Content-Type': 'application/json',
      },
      timeout: 10000,
    });

    if (!response.data || !response.data.messages || !response.data.messages[0]) {
      throw new Error('Invalid response from WhatsApp API');
    }

    logger.debug(`WhatsApp API response for channel ${channel.name}: ${response.data.messages[0].id}`);
  } catch (error) {
    logger.error(`WhatsApp API error for channel ${channel.name}: ${JSON.stringify(error.response?.data || error.message)}`);
    throw new Error(`WhatsApp API error: ${error.response?.data?.error?.message || error.message}`);
  }

  // Update channel stats
  await channel.updateStats({
    views: 0, // Will be updated when webhook received
    reactions: 0,
    shares: 0,
  });

  // Create message record (for tracking purposes)
  const messageDoc = await Message.create({
    from: whatsappCreds.phoneNumberId,
    to: channel.channelId,
    content: this.getMessageContent(),
    type: this.type,
    status: 'sent',
    direction: 'outbound',
    phoneNumberId: whatsappCreds.phoneNumberId,
    clientId: this.clientId,
    whatsappMessageId: response.data.messages[0].id,
    sentAt: new Date(),
    campaignId: this._id,
    metadata: {
      channelName: channel.name,
      channelId: channel.channelId,
      messageType: 'channel',
    },
  });

  return messageDoc;
};

campaignSchema.methods.getMessagePreview = function () {
  switch (this.type) {
    case 'template':
      return `Template: ${this.template.templateName}`;
    case 'text':
      return this.textMessage.content?.substring(0, 50) + '...';
    case 'media':
      return `${this.mediaMessage.mediaType}: ${this.mediaMessage.caption || 'Media'}`;
    default:
      return 'Campaign message';
  }
};

campaignSchema.methods.getMessageContent = function () {
  switch (this.type) {
    case 'template':
      return `Template: ${this.template.templateName}`;
    case 'text':
      return this.textMessage.content;
    case 'media':
      return `${this.mediaMessage.mediaType}: ${this.mediaMessage.caption || 'Media file'}`;
    default:
      return 'Campaign message';
  }
};

campaignSchema.methods.pauseCampaign = async function () {
  if (this.status !== 'running') {
    throw new Error('Only running campaigns can be paused');
  }
  
  this.status = 'paused';
  await this.save();
};

campaignSchema.methods.resumeCampaign = async function () {
  if (this.status !== 'paused') {
    throw new Error('Only paused campaigns can be resumed');
  }
  
  this.status = 'running';
  await this.save();
};

campaignSchema.methods.cancelCampaign = async function () {
  if (['completed', 'cancelled'].includes(this.status)) {
    throw new Error('Campaign cannot be cancelled');
  }
  
  this.status = 'cancelled';
  this.results.completedAt = new Date();
  await this.save();
};

// Static methods
campaignSchema.statics.findActiveCampaigns = function (clientId) {
  return this.find({
    clientId,
    status: { $in: ['scheduled', 'running', 'paused'] },
  }).sort({ createdAt: -1 });
};

campaignSchema.statics.getCampaignStats = async function (clientId) {
  const stats = await this.aggregate([
    { $match: { clientId } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        draft: { $sum: { $cond: [{ $eq: ['$status', 'draft'] }, 1, 0] } },
        scheduled: { $sum: { $cond: [{ $eq: ['$status', 'scheduled'] }, 1, 0] } },
        running: { $sum: { $cond: [{ $eq: ['$status', 'running'] }, 1, 0] } },
        completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
        failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
        totalSent: { $sum: '$progress.sentCount' },
        totalDelivered: { $sum: '$progress.deliveredCount' },
        totalFailed: { $sum: '$progress.failedCount' },
      },
    },
  ]);

  return stats[0] || {
    total: 0,
    draft: 0,
    scheduled: 0,
    running: 0,
    completed: 0,
    failed: 0,
    totalSent: 0,
    totalDelivered: 0,
    totalFailed: 0,
  };
};

const Campaign = mongoose.model('Campaign', campaignSchema);

export default Campaign;
