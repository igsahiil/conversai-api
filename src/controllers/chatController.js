import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import Client from '../models/Client.js';
import Contact from '../models/Contact.js';
import User from '../models/User.js';
import TeamMember from '../models/TeamMember.js';
import SavedReply from '../models/SavedReply.js';
import ConversationEvent from '../models/ConversationEvent.js';
import logger from '../utils/logger.js';
import encryptionService from '../utils/encryption.js';
import axios from 'axios';
import { emitNewMessage, emitConversationUpdate, emitUnreadCountUpdate, emitMessageStatus, emitAgentTyping } from '../services/socketService.js';
import {
  attachBillingToMessage,
  getTemplateCategory,
  prepareMessageBilling,
} from '../services/walletService.js';
import { resolveWhatsAppCredentials } from '../utils/whatsappCredentials.js';
import { normalizePhoneNumber, toWhatsAppRecipient } from '../utils/phoneNumber.js';

const createConversationEvent = async ({
  conversation,
  type,
  title,
  description = '',
  actorId = null,
  metadata = {},
}) => {
  try {
    await ConversationEvent.create({
      clientId: conversation.clientId,
      conversationId: conversation._id,
      type,
      title,
      description,
      actorId,
      metadata,
    });
  } catch (error) {
    logger.error(`Conversation event error: ${error.message}`);
  }
};

const renderSavedReplyContent = (content, variables = {}) =>
  content.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (match, key) => {
    const value = variables[key];
    return value === undefined || value === null ? match : String(value);
  });

const getPhoneCandidates = (phone) => {
  const normalized = normalizePhoneNumber(phone);
  return [...new Set([normalized, normalized.replace(/^\+/, ''), phone].filter(Boolean))];
};

const getPhoneHashes = (phone) => [
  ...new Set(
    getPhoneCandidates(phone).flatMap((candidate) => [
      encryptionService.hash(candidate),
      encryptionService.hash(normalizePhoneNumber(candidate)),
    ])
  ),
];

const getContactDisplayName = (contact) =>
  contact?.name || contact?.metadata?.whatsappName || null;

const canAccessClient = (user, client) =>
  user.role === 'super-admin' ||
  client.userId.toString() === user._id.toString() ||
  client.teamMembers?.some((memberId) => memberId.toString() === user._id.toString());

const serializeMessage = (message) => {
  const decrypted = message.getDecryptedData();
  if (decrypted.media?.url) {
    decrypted.media.originalUrl = decrypted.media.url;
    decrypted.media.url = `/api/v1/media/${message._id}`;
    decrypted.media.proxyUrl = `/api/v1/media/${message._id}`;
    decrypted.media.localUrl = message.metadata?.localMediaUrl || null;
  }
  return decrypted;
};

const applyChatWindowStatus = (conversation) => {
  const expiresAt = conversation.chatWindowExpiresAt
    ? new Date(conversation.chatWindowExpiresAt)
    : null;
  const isOpen = Boolean(expiresAt && expiresAt > new Date());

  conversation.isChatWindowOpen = isOpen;
  return conversation;
};

const enrichConversationsWithContacts = async (conversations) => {
  const rows = conversations.map((conversation) =>
    typeof conversation.toObject === 'function' ? conversation.toObject() : conversation
  );

  const missingContactRows = rows.filter(
    (conversation) => !conversation.contactId || typeof conversation.contactId !== 'object'
  );
  const hashes = [
    ...new Set(
      missingContactRows.flatMap((conversation) =>
        getPhoneHashes(conversation.customerPhone)
      )
    ),
  ].filter(Boolean);

  const contactByHash = new Map();
  if (hashes.length > 0) {
    const clientIds = [
      ...new Set(missingContactRows.map((conversation) => conversation.clientId?.toString()).filter(Boolean)),
    ];
    const contacts = await Contact.find({
      phoneNumberHash: { $in: hashes },
      ...(clientIds.length > 0 ? { clientId: { $in: clientIds } } : {}),
    }).select('clientId name profilePicUrl phoneNumberHash');
    contacts.forEach((contact) => {
      contactByHash.set(`${contact.clientId}:${contact.phoneNumberHash}`, contact);
    });
  }

  return rows.map((conversation) => {
    const populatedContact =
      conversation.contactId && typeof conversation.contactId === 'object'
        ? conversation.contactId
        : null;
    const matchedContact =
      populatedContact ||
      getPhoneHashes(conversation.customerPhone)
        .map((hash) => contactByHash.get(`${conversation.clientId}:${hash}`))
        .find(Boolean);

    if (matchedContact?.name) {
      conversation.customerName = matchedContact.name;
    }
    if (matchedContact?.profilePicUrl) {
      conversation.customerProfilePicUrl = matchedContact.profilePicUrl;
    }
    if (matchedContact?._id && (!conversation.contactId || typeof conversation.contactId !== 'object')) {
      conversation.contactId = matchedContact._id;
    }

    return applyChatWindowStatus(conversation);
  });
};

// @desc    Get all conversations for a client
// @route   GET /api/v1/chat/conversations?clientId=xxx
// @access  Private
export const getConversations = async (req, res, next) => {
  try {
    const {
      clientId,
      status,
      assignedTo,
      search,
      inbox,
      pipelineStatus,
      priority,
      unread,
      snoozed,
      needsReply,
      chatWindowOpen,
      source,
      phoneNumberId,
    } = req.query;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    const user = req.user;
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

    if (pipelineStatus) {
      query.pipelineStatus = pipelineStatus;
    }

    if (priority) {
      query.priority = priority;
    }

    if (source) {
      query.source = source;
    }

    if (phoneNumberId) {
      query.phoneNumberId = phoneNumberId;
    }

    if (unread === 'true') {
      query.unreadCount = { $gt: 0 };
    }

    if (chatWindowOpen === 'true') {
      query.isChatWindowOpen = true;
      query.chatWindowExpiresAt = { $gt: new Date() };
    } else if (chatWindowOpen === 'false') {
      query.$or = [
        { isChatWindowOpen: false },
        { chatWindowExpiresAt: { $lte: new Date() } },
        { chatWindowExpiresAt: null },
      ];
    }

    if (snoozed === 'true') {
      query.snoozedUntil = { $gt: new Date() };
    } else if (snoozed === 'false') {
      query.$and = [
        ...(query.$and || []),
        {
          $or: [
            { snoozedUntil: null },
            { snoozedUntil: { $lte: new Date() } },
          ],
        },
      ];
    }

    if (needsReply === 'true') {
      query.lastCustomerMessageAt = { $ne: null };
      query.$expr = {
        $gt: [
          '$lastCustomerMessageAt',
          { $ifNull: ['$lastAgentMessageAt', new Date(0)] },
        ],
      };
      query.pipelineStatus = { $nin: ['resolved', 'archived', 'blocked'] };
    }

    if (inbox === 'unread') {
      query.unreadCount = { $gt: 0 };
    } else if (inbox === 'unassigned') {
      query.assignedTo = null;
    } else if (inbox === 'mine') {
      query.assignedTo = user._id;
    } else if (inbox === 'archived') {
      query.pipelineStatus = 'archived';
      query.status = 'archived';
    } else if (inbox === 'needsReply') {
      query.lastCustomerMessageAt = { $ne: null };
      query.$expr = {
        $gt: [
          '$lastCustomerMessageAt',
          { $ifNull: ['$lastAgentMessageAt', new Date(0)] },
        ],
      };
      query.pipelineStatus = { $nin: ['resolved', 'archived', 'blocked'] };
    }

    if (user.role === 'team-member') {
      query.assignedTo = user._id;
    } else { 
      if (assignedTo === 'null') {
        query.assignedTo = null;
      } else if (assignedTo) {
        query.assignedTo = assignedTo;
      }
    }

    if (search) {
      query.$or = [
        { customerPhone: { $regex: search, $options: 'i' } },
        { customerName: { $regex: search, $options: 'i' } },
        { lastMessagePreview: { $regex: search, $options: 'i' } },
      ];
    }

    const conversations = await Conversation.find(query)
      .populate('lastMessageId')
      .populate('assignedTo', 'name email')
      .populate('contactId', 'name profilePicUrl')
      .sort({ lastMessageTime: -1 })
      .skip(skip)
      .limit(limit);
    const enrichedConversations = await enrichConversationsWithContacts(conversations);

    const total = await Conversation.countDocuments(query);
    const unreadTotal = await Conversation.countDocuments({ 
      ...query, 
      unreadCount: { $gt: 0 } 
    });

    res.status(200).json({
      success: true,
      count: conversations.length,
      total,
      unreadTotal,
      page,
      pages: Math.ceil(total / limit),
      data: enrichedConversations,
    });
  } catch (error) {
    logger.error(`Get conversations error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single conversation
// @route   GET /api/v1/chat/conversations/:id
// @access  Private
export const getConversation = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id)
      .populate('lastMessageId')
      .populate('assignedTo', 'name email')
      .populate('contactId', 'name profilePicUrl');

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    const [enrichedConversation] = await enrichConversationsWithContacts([conversation]);

    res.status(200).json({
      success: true,
      data: enrichedConversation,
    });
  } catch (error) {
    logger.error(`Get conversation error: ${error.message}`);
    next(error);
  }
};

// @desc    Get or create a conversation for a contact (used by "Start Chat" from contact list)
// @route   POST /api/v1/chat/conversations/get-or-create
// @access  Private
export const getOrCreateConversation = async (req, res, next) => {
  try {
    const { clientId, contactId, phoneNumberId } = req.body;

    if (!clientId || !contactId) {
      return res.status(400).json({
        success: false,
        message: 'clientId and contactId are required',
      });
    }

    const contact = await Contact.findById(contactId);
    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    const decrypted = typeof contact.getDecryptedData === 'function' ? contact.getDecryptedData() : contact.toObject();
    const customerPhone = decrypted.phoneNumber;
    const customerName = decrypted.name || decrypted.metadata?.whatsappName || null;

    if (!customerPhone) {
      return res.status(400).json({
        success: false,
        message: 'Contact has no phone number',
      });
    }

    const resolvedPhoneNumberId = phoneNumberId || contact.phoneNumberId || 'unknown';

    const query = { clientId, customerPhone };
    if (resolvedPhoneNumberId && resolvedPhoneNumberId !== 'unknown') {
      query.phoneNumberId = resolvedPhoneNumberId;
    }

    let conversation = await Conversation.findOne(query).sort({ createdAt: -1 });
    let isNew = false;

    if (!conversation) {
      conversation = await Conversation.create({
        clientId,
        phoneNumberId: resolvedPhoneNumberId,
        customerPhone,
        customerName,
        contactId: contact._id,
        source: 'manual',
        status: 'active',
        pipelineStatus: 'open',
      });
      isNew = true;
      logger.info(`Created new conversation ${conversation._id} for contact ${contactId}`);
    } else if (customerName && !conversation.customerName) {
      conversation.customerName = customerName;
      conversation.contactId = conversation.contactId || contact._id;
      await conversation.save();
    }

    return res.status(200).json({
      success: true,
      data: {
        conversationId: conversation._id,
        customerPhone: conversation.customerPhone,
        customerName: conversation.customerName,
        isNew,
      },
    });
  } catch (error) {
    logger.error(`getOrCreateConversation error: ${error.message}`);
    next(error);
  }
};

// @desc    Get messages for a conversation
// @route   GET /api/v1/chat/conversations/:id/messages
// @access  Private
export const getConversationMessages = async (req, res, next) => {
  try {
    const { id } = req.params;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip = (page - 1) * limit;

    const conversation = await Conversation.findById(id);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    const messages = await Message.find({ conversationId: id })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Message.countDocuments({ conversationId: id });

    // Decrypt messages before sending to frontend
    const decryptedMessages = messages.map(serializeMessage);

    // Mark conversation as read
    if (conversation.unreadCount > 0) {
      await conversation.markAsRead();
    }

    // Disable caching for message list to ensure fresh data
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      'Pragma': 'no-cache',
      'Expires': '0'
    });

    res.status(200).json({
      success: true,
      count: decryptedMessages.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: decryptedMessages.reverse(), // Reverse to show oldest first
    });
  } catch (error) {
    logger.error(`Get conversation messages error: ${error.message}`);
    next(error);
  }
};

// @desc    Get messages for a client
// @route   GET /api/v1/chat/messages?clientId=xxx
// @access  Private
export const getClientMessages = async (req, res, next) => {
  try {
    const {
      clientId,
      status,
      type,
      direction,
      phoneNumberId,
      search,
    } = req.query;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 25), 100);
    const skip = (page - 1) * limit;

    if (!clientId) {
      return res.status(400).json({ success: false, message: 'clientId is required' });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({ success: false, message: 'Client not found' });
    }
    if (!canAccessClient(req.user, client)) {
      return res.status(403).json({ success: false, message: 'Not authorized to view messages for this client' });
    }

    const query = { clientId };
    if (status && status !== 'all') query.status = status;
    if (type && type !== 'all') query.type = type;
    if (direction && direction !== 'all') query.direction = direction;
    if (phoneNumberId) query.phoneNumberId = phoneNumberId;

    const [rows, totalCandidates] = await Promise.all([
      Message.find(query)
        .sort({ createdAt: -1 })
        .limit(search ? 500 : limit)
        .skip(search ? 0 : skip)
        .populate('conversationId', 'customerName customerPhone status unreadCount')
        .populate('templateId', 'name category status'),
      Message.countDocuments(query),
    ]);

    let data = rows.map(serializeMessage);
    if (search) {
      const needle = String(search).toLowerCase();
      data = data.filter((message) =>
        [
          message.from,
          message.to,
          message.content,
          message.whatsappMessageId,
          message.metadata?.templateName,
          message.conversationId?.customerName,
          message.conversationId?.customerPhone,
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(needle))
      );
    }

    const total = search ? data.length : totalCandidates;
    const pagedData = search ? data.slice(skip, skip + limit) : data;

    res.status(200).json({
      success: true,
      count: pagedData.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: pagedData,
    });
  } catch (error) {
    logger.error(`Get client messages error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single message
// @route   GET /api/v1/chat/messages/:id?clientId=xxx
// @access  Private
export const getClientMessage = async (req, res, next) => {
  try {
    const { clientId } = req.query;
    if (!clientId) {
      return res.status(400).json({ success: false, message: 'clientId is required' });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({ success: false, message: 'Client not found' });
    }
    if (!canAccessClient(req.user, client)) {
      return res.status(403).json({ success: false, message: 'Not authorized to view this message' });
    }

    const message = await Message.findOne({ _id: req.params.id, clientId })
      .populate('conversationId', 'customerName customerPhone status unreadCount chatWindowExpiresAt')
      .populate('templateId', 'name category status language');

    if (!message) {
      return res.status(404).json({ success: false, message: 'Message not found' });
    }

    res.status(200).json({
      success: true,
      data: serializeMessage(message),
    });
  } catch (error) {
    logger.error(`Get client message error: ${error.message}`);
    next(error);
  }
};

// @desc    Send text message
// @route   POST /api/v1/chat/send/text
// @access  Private
export const sendTextMessage = async (req, res, next) => {
  try {
    const { clientId, message, previewUrl } = req.body;
    const to = normalizePhoneNumber(req.body.to, req.body.countryCode);
    const whatsappTo = toWhatsAppRecipient(to);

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
        message: 'Not authorized to send messages for this client',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client',
      });
    }

    const whatsappCreds = await resolveWhatsAppCredentials(client, req.body.phoneNumberId);
    const phoneCandidates = getPhoneCandidates(to);

    // Find or create conversation to check chat window status
    let conversation = await Conversation.findOne({
      clientId,
      phoneNumberId: whatsappCreds.phoneNumberId,
      customerPhone: { $in: phoneCandidates },
    });

    // Check if chat window is open
    if (conversation) {
      const windowStatus = conversation.checkChatWindow();
      
      if (!windowStatus.isOpen) {
        return res.status(403).json({
          success: false,
          message: 'Chat window is closed. Cannot send direct messages.',
          error: {
            code: 'CHAT_WINDOW_CLOSED',
            reason: windowStatus.reason,
            expiresAt: windowStatus.expiresAt,
            suggestion: 'Use template messages to initiate conversation with this user.',
            templateEndpoint: '/api/v1/chat/send/template',
          },
        });
      }

      // Save the conversation if window status was auto-updated
      if (!conversation.isChatWindowOpen) {
        await conversation.save();
      }

      logger.info(`Chat window is open for ${to}. Remaining time: ${windowStatus.remainingTime}`);
    } else {
      // No conversation exists, meaning user never messaged us
      return res.status(403).json({
        success: false,
        message: 'Chat window is not open. User has not initiated conversation.',
        error: {
          code: 'CHAT_WINDOW_NOT_OPENED',
          reason: 'User has never sent a message to open the chat window',
          suggestion: 'Use template messages to initiate conversation with this user.',
          templateEndpoint: '/api/v1/chat/send/template',
        },
      });
    }

    // Send message via WhatsApp API
    const whatsappApiUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappCreds.phoneNumberId}/messages`;

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: whatsappTo,
      type: 'text',
      text: {
        preview_url: previewUrl || false,
        body: message,
      },
    };

    const response = await axios.post(whatsappApiUrl, payload, {
      headers: {
        'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        'Content-Type': 'application/json',
      },
    });
    const billingReservation = await prepareMessageBilling({
      clientId,
      category: 'SERVICE',
      whatsappMessageId: response.data.messages[0].id,
      metadata: { sendType: 'service_text' },
    });

    // Find or create contact
    const contact = await Contact.findOrCreate(clientId, to, {
      phoneNumberId: whatsappCreds.phoneNumberId,
      source: 'whatsapp',
    });
    const contactDisplayName = getContactDisplayName(contact);

    // Update contact's last message time
    await contact.updateLastMessage();

    // Update conversation (already fetched above during window check)
    if (contactDisplayName && !conversation.customerName) {
      conversation.customerName = contactDisplayName;
    }
    if (!conversation.contactId) {
      conversation.contactId = contact._id;
    }
    conversation.lastMessagePreview = message.substring(0, 100);
    conversation.lastMessageTime = new Date();
    conversation.lastAgentMessageAt = new Date();
    if (!conversation.firstResponseAt && conversation.lastCustomerMessageAt) {
      conversation.firstResponseAt = new Date();
    }
    if (conversation.pipelineStatus === 'resolved') {
      conversation.pipelineStatus = 'open';
      conversation.resolvedAt = null;
    }
    await conversation.save();

    // Save message to database
    const messageDoc = await Message.create({
      from: whatsappCreds.phoneNumberId,
      to: to,
      content: message,
      type: 'text',
      status: 'sent',
      direction: 'outbound',
      phoneNumberId: whatsappCreds.phoneNumberId,
      clientId,
      conversationId: conversation._id,
      whatsappMessageId: response.data.messages[0].id,
      metadata: {
        billing: billingReservation.billingSummary,
      },
      sentAt: new Date(),
    });
    await attachBillingToMessage({
      billingEvent: billingReservation.billingEvent,
      messageDoc,
      whatsappMessageId: response.data.messages[0].id,
    });

    // Update conversation's last message
    conversation.lastMessageId = messageDoc._id;
    await conversation.save();

    logger.info(`Text message sent to ${to} for client ${client.name}`);

    // Emit WebSocket events
    try {
      const populatedMessage = await Message.findById(messageDoc._id)
        .populate('clientId', 'name email')
        .populate('conversationId');
      
      // Decrypt message before emitting
      const decryptedMessage = populatedMessage.getDecryptedData();
      
      emitNewMessage(conversation._id.toString(), decryptedMessage);
      
      const populatedConversation = await Conversation.findById(conversation._id)
        .populate('lastMessageId')
        .populate('assignedTo', 'name email');
      
      emitConversationUpdate(client._id.toString(), populatedConversation);
    } catch (socketError) {
      logger.error(`WebSocket emission error: ${socketError.message}`);
    }

    res.status(200).json({
      success: true,
      message: 'Message sent successfully',
      data: {
        messageId: messageDoc._id,
        whatsappMessageId: response.data.messages[0].id,
        conversationId: conversation._id,
      },
      whatsappResponse: response.data,
    });
  } catch (error) {
    logger.error(`Send text message error: ${error.message}`);

    if (error.response) {
      return res.status(error.response.status).json({
        success: false,
        message: 'Failed to send message via WhatsApp',
        error: error.response.data,
      });
    }

    next(error);
  }
};

// @desc    Send media message (image, video, document, audio)
// @route   POST /api/v1/chat/send/media
// @access  Private
export const sendMediaMessage = async (req, res, next) => {
  try {
    const { clientId, type, mediaUrl, caption, filename } = req.body;
    const to = normalizePhoneNumber(req.body.to, req.body.countryCode);
    const whatsappTo = toWhatsAppRecipient(to);

    // Validate media type
    const validTypes = ['image', 'video', 'document', 'audio'];
    if (!validTypes.includes(type)) {
      return res.status(400).json({
        success: false,
        message: `Invalid media type. Must be one of: ${validTypes.join(', ')}`,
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
        message: 'Not authorized to send messages for this client',
      });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected',
      });
    }

    const whatsappCreds = await resolveWhatsAppCredentials(client, req.body.phoneNumberId);
    const phoneCandidates = getPhoneCandidates(to);

    // Find or create conversation to check chat window status
    let conversation = await Conversation.findOne({
      clientId,
      phoneNumberId: whatsappCreds.phoneNumberId,
      customerPhone: { $in: phoneCandidates },
    });

    // Check if chat window is open
    if (conversation) {
      const windowStatus = conversation.checkChatWindow();
      
      if (!windowStatus.isOpen) {
        return res.status(403).json({
          success: false,
          message: 'Chat window is closed. Cannot send direct messages.',
          error: {
            code: 'CHAT_WINDOW_CLOSED',
            reason: windowStatus.reason,
            expiresAt: windowStatus.expiresAt,
            suggestion: 'Use template messages to initiate conversation with this user.',
            templateEndpoint: '/api/v1/chat/send/template',
          },
        });
      }

      // Save the conversation if window status was auto-updated
      if (!conversation.isChatWindowOpen) {
        await conversation.save();
      }

      logger.info(`Chat window is open for ${to}. Remaining time: ${windowStatus.remainingTime}`);
    } else {
      // No conversation exists, meaning user never messaged us
      return res.status(403).json({
        success: false,
        message: 'Chat window is not open. User has not initiated conversation.',
        error: {
          code: 'CHAT_WINDOW_NOT_OPENED',
          reason: 'User has never sent a message to open the chat window',
          suggestion: 'Use template messages to initiate conversation with this user.',
          templateEndpoint: '/api/v1/chat/send/template',
        },
      });
    }

    // Build media payload
    const mediaPayload = {
      link: mediaUrl,
    };

    if (caption && (type === 'image' || type === 'video')) {
      mediaPayload.caption = caption;
    }

    if (filename && type === 'document') {
      mediaPayload.filename = filename;
    }

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: whatsappTo,
      type: type,
      [type]: mediaPayload,
    };

    const whatsappApiUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappCreds.phoneNumberId}/messages`;

    const response = await axios.post(whatsappApiUrl, payload, {
      headers: {
        'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        'Content-Type': 'application/json',
      },
    });
    const billingReservation = await prepareMessageBilling({
      clientId,
      category: 'SERVICE',
      whatsappMessageId: response.data.messages[0].id,
      metadata: { sendType: 'service_media', mediaType: type },
    });

    // Find or create contact
    const contact = await Contact.findOrCreate(clientId, to, {
      phoneNumberId: whatsappCreds.phoneNumberId,
      source: 'whatsapp',
    });
    const contactDisplayName = getContactDisplayName(contact);

    // Update contact's last message time
    await contact.updateLastMessage();

    // Update conversation (already fetched above during window check)
    if (contactDisplayName && !conversation.customerName) {
      conversation.customerName = contactDisplayName;
    }
    if (!conversation.contactId) {
      conversation.contactId = contact._id;
    }
    conversation.lastMessagePreview = `📎 ${type.charAt(0).toUpperCase() + type.slice(1)}`;
    conversation.lastMessageTime = new Date();
    conversation.lastAgentMessageAt = new Date();
    if (!conversation.firstResponseAt && conversation.lastCustomerMessageAt) {
      conversation.firstResponseAt = new Date();
    }
    if (conversation.pipelineStatus === 'resolved') {
      conversation.pipelineStatus = 'open';
      conversation.resolvedAt = null;
    }
    await conversation.save();

    // Save message
    logger.info(`Saving outbound media message with URL: ${mediaUrl}`);
    const messageDoc = await Message.create({
      from: whatsappCreds.phoneNumberId,
      to: to,
      content: caption || `${type} message`,
      type: type,
      status: 'sent',
      direction: 'outbound',
      phoneNumberId: whatsappCreds.phoneNumberId,
      clientId,
      conversationId: conversation._id,
      whatsappMessageId: response.data.messages[0].id,
      media: {
        url: mediaUrl,
        caption: caption,
        filename: filename,
      },
      metadata: {
        billing: billingReservation.billingSummary,
      },
      sentAt: new Date(),
    });
    await attachBillingToMessage({
      billingEvent: billingReservation.billingEvent,
      messageDoc,
      whatsappMessageId: response.data.messages[0].id,
    });

    conversation.lastMessageId = messageDoc._id;
    await conversation.save();

    logger.info(`${type} message sent to ${to} for client ${client.name}`);

    // Emit WebSocket events
    try {
      const populatedMessage = await Message.findById(messageDoc._id)
        .populate('clientId', 'name email')
        .populate('conversationId');
      
      // Decrypt message before emitting
      const decryptedMessage = populatedMessage.getDecryptedData();
      
      emitNewMessage(conversation._id.toString(), decryptedMessage);
      
      const populatedConversation = await Conversation.findById(conversation._id)
        .populate('lastMessageId')
        .populate('assignedTo', 'name email');
      
      emitConversationUpdate(client._id.toString(), populatedConversation);
    } catch (socketError) {
      logger.error(`WebSocket emission error: ${socketError.message}`);
    }

    res.status(200).json({
      success: true,
      message: 'Media message sent successfully',
      data: {
        messageId: messageDoc._id,
        whatsappMessageId: response.data.messages[0].id,
        conversationId: conversation._id,
      },
      whatsappResponse: response.data,
    });
  } catch (error) {
    logger.error(`Send media message error: ${error.message}`);

    if (error.response) {
      return res.status(error.response.status).json({
        success: false,
        message: 'Failed to send media message',
        error: error.response.data,
      });
    }

    next(error);
  }
};

// @desc    Send template message
// @route   POST /api/v1/chat/send/template
// @access  Private
export const sendTemplateMessage = async (req, res, next) => {
  let billingReservation = null;
  try {
    const { clientId, templateName, language, components, phoneNumberId } = req.body;
    const to = normalizePhoneNumber(req.body.to, req.body.countryCode);
    const whatsappTo = toWhatsAppRecipient(to);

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
        message: 'Not authorized',
      });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp not connected',
      });
    }

    const whatsappCreds = await resolveWhatsAppCredentials(client, phoneNumberId);
    const templateCategory = await getTemplateCategory({ clientId, templateName });
    billingReservation = await prepareMessageBilling({
      clientId,
      category: templateCategory,
      metadata: {
        templateName,
        language: language || 'en_US',
        sendType: 'template',
      },
    });

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: whatsappTo,
      type: 'template',
      template: {
        name: templateName,
        language: {
          code: language || 'en_US',
        },
        components: components || [],
      },
    };

    const whatsappApiUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappCreds.phoneNumberId}/messages`;

    const response = await axios.post(whatsappApiUrl, payload, {
      headers: {
        'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    // Find or create contact
    const contact = await Contact.findOrCreate(clientId, to, {
      phoneNumberId: whatsappCreds.phoneNumberId,
      source: 'whatsapp',
    });
    const contactDisplayName = getContactDisplayName(contact);

    // Update contact's last message time
    await contact.updateLastMessage();

    // Find or create conversation
    let conversation = await Conversation.findOne({
      clientId,
      phoneNumberId: whatsappCreds.phoneNumberId,
      customerPhone: to,
    });

    if (!conversation) {
      conversation = await Conversation.create({
        clientId,
        phoneNumberId: whatsappCreds.phoneNumberId,
        customerPhone: to,
        customerName: contactDisplayName,
        contactId: contact._id,
        lastMessagePreview: `Template: ${templateName}`,
        lastMessageTime: new Date(),
        lastAgentMessageAt: new Date(),
        source: 'manual',
      });
    } else {
      if (contactDisplayName && !conversation.customerName) {
        conversation.customerName = contactDisplayName;
      }
      if (!conversation.contactId) {
        conversation.contactId = contact._id;
      }
      conversation.lastMessagePreview = `Template: ${templateName}`;
      conversation.lastMessageTime = new Date();
      conversation.lastAgentMessageAt = new Date();
      if (!conversation.firstResponseAt && conversation.lastCustomerMessageAt) {
        conversation.firstResponseAt = new Date();
      }
      await conversation.save();
    }

    const messageDoc = await Message.create({
      from: whatsappCreds.phoneNumberId,
      to: to,
      content: `Template: ${templateName}`,
      type: 'template',
      status: 'sent',
      direction: 'outbound',
      phoneNumberId: whatsappCreds.phoneNumberId,
      clientId,
      conversationId: conversation._id,
      whatsappMessageId: response.data.messages[0].id,
      sentAt: new Date(),
      metadata: {
        templateName,
        templateLanguage: language || 'en_US',
        templateComponents: components || [],
        billing: billingReservation.billingSummary,
      },
    });

    await attachBillingToMessage({
      billingEvent: billingReservation.billingEvent,
      messageDoc,
      whatsappMessageId: response.data.messages[0].id,
    });

    conversation.lastMessageId = messageDoc._id;
    await conversation.save();

    logger.info(`Template message sent to ${to}`);

    // Emit WebSocket events
    try {
      const populatedMessage = await Message.findById(messageDoc._id)
        .populate('clientId', 'name email')
        .populate('conversationId');
      
      // Decrypt message before emitting
      const decryptedMessage = populatedMessage.getDecryptedData();
      
      emitNewMessage(conversation._id.toString(), decryptedMessage);
      
      const populatedConversation = await Conversation.findById(conversation._id)
        .populate('lastMessageId')
        .populate('assignedTo', 'name email');
      
      emitConversationUpdate(client._id.toString(), populatedConversation);
    } catch (socketError) {
      logger.error(`WebSocket emission error: ${socketError.message}`);
    }

    res.status(200).json({
      success: true,
      message: 'Template message sent successfully',
      data: {
        messageId: messageDoc._id,
        whatsappMessageId: response.data.messages[0].id,
        conversationId: conversation._id,
      },
      whatsappResponse: response.data,
    });
  } catch (error) {
    logger.error(`Send template message error: ${error.message}`);

    if (billingReservation?.billingEvent) {
      const { releaseWalletReservation } = await import('../services/walletService.js');
      await releaseWalletReservation({
        billingEvent: billingReservation.billingEvent,
        reason: error.response?.data?.error?.message || error.message,
      });
    }

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        wallet: error.wallet,
      });
    }

    if (error.response) {
      return res.status(error.response.status).json({
        success: false,
        message: 'Failed to send template message',
        error: error.response.data,
      });
    }

    next(error);
  }
};


// @desc    Send first template message
// @route   POST /api/v1/chat/send/first-template
// @access  Private
export const sendFirstTemplateMessage = async (req, res, next) => {
  let billingReservation = null;
  try {
    const { clientId, templateName, language, components, phoneNumberId } = req.body;
    const to = normalizePhoneNumber(req.body.to, req.body.countryCode);
    const whatsappTo = toWhatsAppRecipient(to);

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
        message: 'Not authorized',
      });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp not connected',
      });
    }

    const whatsappCreds = await resolveWhatsAppCredentials(client, phoneNumberId);
    const templateCategory = await getTemplateCategory({ clientId, templateName });
    billingReservation = await prepareMessageBilling({
      clientId,
      category: templateCategory,
      metadata: {
        templateName,
        language: language || 'en_US',
        sendType: 'first_template',
      },
    });

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: whatsappTo,
      type: 'template',
      template: {
        name: templateName,
        language: {
          code: language || 'en_US',
        },
        components: components || [],
      },
    };

    const whatsappApiUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappCreds.phoneNumberId}/messages`;

    const response = await axios.post(whatsappApiUrl, payload, {
      headers: {
        'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    // Find or create contact
    const contact = await Contact.findOrCreate(clientId, to, {
      phoneNumberId: whatsappCreds.phoneNumberId,
      source: 'whatsapp',
    });
    const contactDisplayName = getContactDisplayName(contact);

    // Update contact's last message time
    await contact.updateLastMessage();

    // Find or create conversation
    let conversation = await Conversation.findOne({
      clientId,
      phoneNumberId: whatsappCreds.phoneNumberId,
      customerPhone: to,
    });

    if (!conversation) {
      conversation = await Conversation.create({
        clientId,
        phoneNumberId: whatsappCreds.phoneNumberId,
        customerPhone: to,
        customerName: contactDisplayName,
        contactId: contact._id,
        lastMessagePreview: `Template: ${templateName}`,
        lastMessageTime: new Date(),
        lastAgentMessageAt: new Date(),
        source: 'manual',
      });
    } else {
      if (contactDisplayName && !conversation.customerName) {
        conversation.customerName = contactDisplayName;
      }
      if (!conversation.contactId) {
        conversation.contactId = contact._id;
      }
      conversation.lastMessagePreview = `Template: ${templateName}`;
      conversation.lastMessageTime = new Date();
      conversation.lastAgentMessageAt = new Date();
      if (!conversation.firstResponseAt && conversation.lastCustomerMessageAt) {
        conversation.firstResponseAt = new Date();
      }
      await conversation.save();
    }

    const messageDoc = await Message.create({
      from: whatsappCreds.phoneNumberId,
      to: to,
      content: `Template: ${templateName}`,
      type: 'template',
      status: 'sent',
      direction: 'outbound',
      phoneNumberId: whatsappCreds.phoneNumberId,
      clientId,
      conversationId: conversation._id,
      whatsappMessageId: response.data.messages[0].id,
      sentAt: new Date(),
      metadata: {
        templateName,
        templateLanguage: language || 'en_US',
        templateComponents: components || [],
        billing: billingReservation.billingSummary,
      },
    });

    await attachBillingToMessage({
      billingEvent: billingReservation.billingEvent,
      messageDoc,
      whatsappMessageId: response.data.messages[0].id,
    });

    conversation.lastMessageId = messageDoc._id;
    await conversation.save();

    logger.info(`Template message sent to ${to}`);

    // Emit WebSocket events
    try {
      const populatedMessage = await Message.findById(messageDoc._id)
        .populate('clientId', 'name email')
        .populate('conversationId');
      
      // Decrypt message before emitting
      const decryptedMessage = populatedMessage.getDecryptedData();
      
      emitNewMessage(conversation._id.toString(), decryptedMessage);
      
      const populatedConversation = await Conversation.findById(conversation._id)
        .populate('lastMessageId')
        .populate('assignedTo', 'name email');
      
      emitConversationUpdate(client._id.toString(), populatedConversation);
    } catch (socketError) {
      logger.error(`WebSocket emission error: ${socketError.message}`);
    }

    res.status(200).json({
      success: true,
      message: 'Template message sent successfully',
      data: {
        messageId: messageDoc._id,
        whatsappMessageId: response.data.messages[0].id,
        conversationId: conversation._id,
      },
      whatsappResponse: response.data,
    });
  } catch (error) {
    logger.error(`Send template message error: ${error.message}`);

    if (billingReservation?.billingEvent) {
      const { releaseWalletReservation } = await import('../services/walletService.js');
      await releaseWalletReservation({
        billingEvent: billingReservation.billingEvent,
        reason: error.response?.data?.error?.message || error.message,
      });
    }

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        wallet: error.wallet,
      });
    }

    if (error.response) {
      return res.status(error.response.status).json({
        success: false,
        message: 'Failed to send template message',
        error: error.response.data,
      });
    }

    next(error);
  }
};

// @desc    Mark conversation as read
// @route   PUT /api/v1/chat/conversations/:id/read
// @access  Private
export const markConversationAsRead = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    // Get client to access WhatsApp credentials
    const client = await Client.findById(conversation.clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Mark conversation as read
    await conversation.markAsRead();

    // Mark all unread inbound messages in this conversation as read
    const unreadMessages = await Message.find({
      conversationId: req.params.id,
      direction: 'inbound',
      status: { $ne: 'read' },
      whatsappMessageId: { $exists: true, $ne: null }
    });

    const readAt = new Date();
    
    // Update all unread messages to read status
    await Message.updateMany(
      {
        conversationId: req.params.id,
        direction: 'inbound',
        status: { $ne: 'read' }
      },
      {
        $set: {
          status: 'read',
          readAt: readAt
        }
      }
    );

    // Send read receipts to WhatsApp for each message
    if (client.isWhatsAppConnected()) {
      const whatsappCreds = await resolveWhatsAppCredentials(client, conversation.phoneNumberId);
      const whatsappApiUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappCreds.phoneNumberId}/messages`;

      const readReceiptPromises = unreadMessages.map(async (message) => {
        if (message.whatsappMessageId) {
          try {
            await axios.post(
              whatsappApiUrl,
              {
                messaging_product: 'whatsapp',
                status: 'read',
                message_id: message.whatsappMessageId
              },
              {
                headers: {
                  'Authorization': `Bearer ${whatsappCreds.accessToken}`,
                  'Content-Type': 'application/json',
                },
              }
            );
            logger.info(`Read receipt sent to WhatsApp for message: ${message.whatsappMessageId}`);
          } catch (error) {
            logger.error(`Failed to send read receipt to WhatsApp for message ${message.whatsappMessageId}: ${error.message}`);
          }
        }
      });

      // Send all read receipts in parallel
      await Promise.allSettled(readReceiptPromises);
    }

    // Emit WebSocket events for each message status update
    try {
      emitUnreadCountUpdate(client._id.toString(), conversation._id.toString(), 0);
      
      // Emit status update for each message that was marked as read
      for (const message of unreadMessages) {
        emitMessageStatus(
          conversation._id.toString(),
          message._id.toString(),
          'read',
          readAt
        );
      }
    } catch (socketError) {
      logger.error(`WebSocket emission error: ${socketError.message}`);
    }

    // Fetch updated messages to verify they were marked as read
    const updatedMessages = await Message.find({
      conversationId: req.params.id,
      direction: 'inbound'
    }).select('_id whatsappMessageId status readAt').sort({ createdAt: -1 }).limit(10);

    res.status(200).json({
      success: true,
      message: 'Conversation marked as read',
      data: conversation,
      messagesUpdated: unreadMessages.length,
      readReceiptsSent: unreadMessages.filter(m => m.whatsappMessageId).length,
      updatedMessages: updatedMessages
    });
  } catch (error) {
    logger.error(`Mark conversation as read error: ${error.message}`);
    next(error);
  }
};

// @desc    Archive conversation
// @route   PUT /api/v1/chat/conversations/:id/archive
// @access  Private
export const archiveConversation = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    await conversation.archive();

    res.status(200).json({
      success: true,
      message: 'Conversation archived',
      data: conversation,
    });
  } catch (error) {
    logger.error(`Archive conversation error: ${error.message}`);
    next(error);
  }
};

// @desc    Unarchive conversation
// @route   PUT /api/v1/chat/conversations/:id/unarchive
// @access  Private
export const unarchiveConversation = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    await conversation.unarchive();

    res.status(200).json({
      success: true,
      message: 'Conversation unarchived',
      data: conversation,
    });
  } catch (error) {
    logger.error(`Unarchive conversation error: ${error.message}`);
    next(error);
  }
};

// @desc    Send typing indicator
// @route   POST /api/v1/chat/conversations/:id/typing
// @access  Private
export const sendTypingIndicator = async (req, res, next) => {
  try {
    const { isTyping } = req.body;
    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    const client = await Client.findById(conversation.clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Emit typing indicator via WebSocket to other agents
    try {
      emitAgentTyping(conversation._id.toString(), req.user._id.toString(), isTyping);
    } catch (socketError) {
      logger.error(`WebSocket emission error: ${socketError.message}`);
    }

    // Note: WhatsApp Cloud API does not support sending typing indicators to customers
    // Typing indicators only work for agent-to-agent visibility via WebSocket
    // Customer typing is received via webhook when they type in WhatsApp

    res.status(200).json({
      success: true,
      message: 'Typing indicator sent',
      data: {
        conversationId: conversation._id,
        isTyping,
      },
    });
  } catch (error) {
    logger.error(`Send typing indicator error: ${error.message}`);
    next(error);
  }
};

// @desc    Assign conversation to team member
// @route   PUT /api/v1/chat/conversations/:id/assign
// @access  Private (Admin/Owner only)
export const assignConversation = async (req, res, next) => {
  try {
    const { userId } = req.body;
    const conversation = await Conversation.findById(req.params.id)
      .populate('assignedTo', 'name email');

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    // Verify the user exists and is a team member of this client
    if (userId) {
      const user = await User.findById(userId);
      if (!user) {
        return res.status(404).json({
          success: false,
          message: 'User not found',
        });
      }

      // Check if user is a team member of this client
      const teamMember = await TeamMember.findOne({
        clientId: conversation.clientId,
        userId: userId,
        status: 'accepted',
      });

      const client = await Client.findById(conversation.clientId);
      const isOwner = client.userId.toString() === userId;

      if (!teamMember && !isOwner) {
        return res.status(400).json({
          success: false,
          message: 'User is not a team member of this client',
        });
      }
    }

    const previousAssignee = conversation.assignedTo;
    conversation.assignedTo = userId || null;
    await conversation.save();

    // Populate the assignedTo field
    await conversation.populate('assignedTo', 'name email avatar');

    // Emit socket event to notify team member of assignment
    try {
      emitConversationUpdate(conversation.clientId.toString(), conversation);
      if (userId) {
        logger.info(`Conversation ${conversation._id} assigned to user ${userId}`);
      } else {
        logger.info(`Conversation ${conversation._id} unassigned`);
      }
    } catch (socketError) {
      logger.error(`Socket emission error: ${socketError.message}`);
    }

    res.status(200).json({
      success: true,
      message: userId ? 'Conversation assigned successfully' : 'Conversation unassigned successfully',
      data: conversation,
    });
  } catch (error) {
    logger.error(`Assign conversation error: ${error.message}`);
    next(error);
  }
};

// @desc    Unassign conversation
// @route   PUT /api/v1/chat/conversations/:id/unassign
// @access  Private (Admin/Owner only)
export const unassignConversation = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    conversation.assignedTo = null;
    await conversation.save();

    // Emit socket event
    try {
      emitConversationUpdate(conversation.clientId.toString(), conversation);
      logger.info(`Conversation ${conversation._id} unassigned`);
    } catch (socketError) {
      logger.error(`Socket emission error: ${socketError.message}`);
    }

    res.status(200).json({
      success: true,
      message: 'Conversation unassigned successfully',
      data: conversation,
    });
  } catch (error) {
    logger.error(`Unassign conversation error: ${error.message}`);
    next(error);
  }
};

// @desc    Update conversation inbox state
// @route   PATCH /api/v1/chat/conversations/:id/state
// @access  Private
export const updateConversationState = async (req, res, next) => {
  try {
    const { pipelineStatus, priority, snoozedUntil, notes, source } = req.body;
    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found',
      });
    }

    const previous = {
      pipelineStatus: conversation.pipelineStatus,
      priority: conversation.priority,
      snoozedUntil: conversation.snoozedUntil,
      notes: conversation.notes,
      source: conversation.source,
    };

    if (pipelineStatus !== undefined) {
      conversation.pipelineStatus = pipelineStatus;
      if (pipelineStatus === 'resolved') {
        conversation.resolvedAt = new Date();
      } else if (pipelineStatus === 'archived') {
        conversation.status = 'archived';
      } else if (pipelineStatus === 'blocked') {
        conversation.status = 'blocked';
      } else if (['open', 'pending'].includes(pipelineStatus)) {
        conversation.status = 'active';
        conversation.resolvedAt = null;
      }
    }

    if (priority !== undefined) conversation.priority = priority;
    if (snoozedUntil !== undefined) {
      conversation.snoozedUntil = snoozedUntil ? new Date(snoozedUntil) : null;
      if (conversation.snoozedUntil) conversation.pipelineStatus = 'pending';
    }
    if (notes !== undefined) conversation.notes = notes;
    if (source !== undefined) conversation.source = source;

    await conversation.save();
    await conversation.populate('assignedTo', 'name email avatar');

    const eventTitle =
      pipelineStatus !== undefined
        ? `Status changed to ${conversation.pipelineStatus}`
        : priority !== undefined
          ? `Priority changed to ${conversation.priority}`
          : snoozedUntil !== undefined
            ? conversation.snoozedUntil
              ? 'Conversation snoozed'
              : 'Conversation unsnoozed'
            : notes !== undefined
              ? 'Internal note updated'
              : 'Conversation updated';

    await createConversationEvent({
      conversation,
      type: notes !== undefined ? 'note' : snoozedUntil !== undefined ? 'snooze' : pipelineStatus !== undefined ? 'status' : 'priority',
      title: eventTitle,
      actorId: req.user?._id,
      metadata: { previous, current: req.body },
    });

    try {
      emitConversationUpdate(conversation.clientId.toString(), conversation);
    } catch (socketError) {
      logger.error(`Socket emission error: ${socketError.message}`);
    }

    res.status(200).json({
      success: true,
      message: 'Conversation updated',
      data: conversation,
    });
  } catch (error) {
    logger.error(`Update conversation state error: ${error.message}`);
    next(error);
  }
};

// @desc    Get conversation timeline events
// @route   GET /api/v1/chat/conversations/:id/events
// @access  Private
export const getConversationEvents = async (req, res, next) => {
  try {
    const limit = parseInt(req.query.limit) || 50;
    const events = await ConversationEvent.find({ conversationId: req.params.id })
      .populate('actorId', 'name email')
      .sort({ createdAt: -1 })
      .limit(limit);

    res.status(200).json({
      success: true,
      count: events.length,
      data: events,
    });
  } catch (error) {
    logger.error(`Get conversation events error: ${error.message}`);
    next(error);
  }
};

// @desc    Saved replies for a client
// @route   GET/POST /api/v1/chat/saved-replies
// @access  Private
export const getSavedReplies = async (req, res, next) => {
  try {
    const { clientId, search, category } = req.query;
    if (!clientId) {
      return res.status(400).json({ success: false, message: 'clientId is required' });
    }

    const query = { clientId, isActive: true };
    if (category) query.category = category;
    if (search) {
      query.$or = [
        { title: { $regex: search, $options: 'i' } },
        { content: { $regex: search, $options: 'i' } },
        { category: { $regex: search, $options: 'i' } },
      ];
    }

    const replies = await SavedReply.find(query).sort({ category: 1, usageCount: -1, title: 1 });
    res.status(200).json({ success: true, count: replies.length, data: replies });
  } catch (error) {
    logger.error(`Get saved replies error: ${error.message}`);
    next(error);
  }
};

export const createSavedReply = async (req, res, next) => {
  try {
    const { clientId, title, category, content } = req.body;
    if (!clientId || !title || !content) {
      return res.status(400).json({ success: false, message: 'clientId, title and content are required' });
    }

    const variables = [...content.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((match) => match[1]);
    const reply = await SavedReply.create({
      clientId,
      title,
      category: category || 'General',
      content,
      variables: [...new Set(variables)],
      createdBy: req.user?._id,
    });

    res.status(201).json({ success: true, message: 'Saved reply created', data: reply });
  } catch (error) {
    logger.error(`Create saved reply error: ${error.message}`);
    next(error);
  }
};

export const updateSavedReply = async (req, res, next) => {
  try {
    const updates = { ...req.body };
    if (updates.content) {
      updates.variables = [...new Set([...updates.content.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((match) => match[1]))];
    }
    const reply = await SavedReply.findByIdAndUpdate(req.params.id, updates, { new: true });
    if (!reply) {
      return res.status(404).json({ success: false, message: 'Saved reply not found' });
    }
    res.status(200).json({ success: true, message: 'Saved reply updated', data: reply });
  } catch (error) {
    logger.error(`Update saved reply error: ${error.message}`);
    next(error);
  }
};

export const deleteSavedReply = async (req, res, next) => {
  try {
    const reply = await SavedReply.findByIdAndUpdate(req.params.id, { isActive: false }, { new: true });
    if (!reply) {
      return res.status(404).json({ success: false, message: 'Saved reply not found' });
    }
    res.status(200).json({ success: true, message: 'Saved reply deleted' });
  } catch (error) {
    logger.error(`Delete saved reply error: ${error.message}`);
    next(error);
  }
};

export const renderSavedReply = async (req, res, next) => {
  try {
    const reply = await SavedReply.findById(req.params.id);
    if (!reply || !reply.isActive) {
      return res.status(404).json({ success: false, message: 'Saved reply not found' });
    }

    reply.usageCount += 1;
    await reply.save();

    res.status(200).json({
      success: true,
      data: {
        ...reply.toObject(),
        renderedContent: renderSavedReplyContent(reply.content, req.body.variables || {}),
      },
    });
  } catch (error) {
    logger.error(`Render saved reply error: ${error.message}`);
    next(error);
  }
};

// @desc    Bulk assign conversations to team member
// @route   POST /api/v1/chat/conversations/bulk-assign
// @access  Private (Admin/Owner only)
export const bulkAssignConversations = async (req, res, next) => {
  try {
    const { conversationIds, userId } = req.body;

    if (!conversationIds || !Array.isArray(conversationIds) || conversationIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'conversationIds array is required',
      });
    }

    // Verify the user exists and get their team memberships
    if (userId) {
      const user = await User.findById(userId);
      if (!user) {
        return res.status(404).json({
          success: false,
          message: 'User not found',
        });
      }
    }

    // Update all conversations
    const result = await Conversation.updateMany(
      { _id: { $in: conversationIds } },
      { $set: { assignedTo: userId || null } }
    );

    // Emit socket events for each conversation
    const conversations = await Conversation.find({ _id: { $in: conversationIds } })
      .populate('assignedTo', 'name email avatar');
    
    conversations.forEach(conv => {
      try {
        emitConversationUpdate(conv.clientId.toString(), conv);
      } catch (socketError) {
        logger.error(`Socket emission error: ${socketError.message}`);
      }
    });

    logger.info(`Bulk assigned ${result.modifiedCount} conversations to user ${userId}`);

    res.status(200).json({
      success: true,
      message: `${result.modifiedCount} conversations ${userId ? 'assigned' : 'unassigned'} successfully`,
      data: {
        modifiedCount: result.modifiedCount,
      },
    });
  } catch (error) {
    logger.error(`Bulk assign conversations error: ${error.message}`);
    next(error);
  }
};

// @desc    Get assigned conversations for current user
// @route   GET /api/v1/chat/conversations/my-assignments?clientId=xxx
// @access  Private
export const getMyAssignedConversations = async (req, res, next) => {
  try {
    const { clientId } = req.query;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    // Get conversations assigned to current user
    const query = {
      clientId,
      assignedTo: req.user._id,
      status: { $ne: 'archived' },
    };

    const conversations = await Conversation.find(query)
      .populate('assignedTo', 'name email avatar')
      .sort({ lastMessageTime: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Conversation.countDocuments(query);

    res.status(200).json({
      success: true,
      count: conversations.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: conversations,
    });
  } catch (error) {
    logger.error(`Get my assigned conversations error: ${error.message}`);
    next(error);
  }
};

// @desc    Get chat statistics
// @route   GET /api/v1/chat/stats?clientId=xxx
// @access  Private
export const getChatStats = async (req, res, next) => {
  try {
    const { clientId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const totalConversations = await Conversation.countDocuments({ clientId });
    const activeConversations = await Conversation.countDocuments({ 
      clientId, 
      status: 'active' 
    });
    const archivedConversations = await Conversation.countDocuments({ 
      clientId, 
      status: 'archived' 
    });
    const unreadConversations = await Conversation.countDocuments({ 
      clientId, 
      unreadCount: { $gt: 0 } 
    });

    const totalMessages = await Message.countDocuments({ clientId });
    const sentMessages = await Message.countDocuments({ 
      clientId, 
      direction: 'outbound' 
    });
    const receivedMessages = await Message.countDocuments({ 
      clientId, 
      direction: 'inbound' 
    });

    res.status(200).json({
      success: true,
      data: {
        conversations: {
          total: totalConversations,
          active: activeConversations,
          archived: archivedConversations,
          unread: unreadConversations,
        },
        messages: {
          total: totalMessages,
          sent: sentMessages,
          received: receivedMessages,
        },
      },
    });
  } catch (error) {
    logger.error(`Get chat stats error: ${error.message}`);
    next(error);
  }
};

// @desc    Check chat window status for a conversation
// @route   GET /api/v1/chat/window-status?clientId=xxx&phone=xxx
// @access  Private
export const getChatWindowStatus = async (req, res, next) => {
  try {
    const { clientId } = req.query;
    const phone = normalizePhoneNumber(req.query.phone, req.query.countryCode);
    const phoneCandidates = [...new Set([phone, phone.replace(/^\+/, ''), req.query.phone].filter(Boolean))];

    if (!clientId || !phone) {
      return res.status(400).json({
        success: false,
        message: 'clientId and phone are required',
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

    // Find conversation
    const conversation = await Conversation.findOne({
      clientId,
      customerPhone: { $in: phoneCandidates },
    });

    if (!conversation) {
      return res.status(200).json({
        success: true,
        data: {
          isOpen: false,
          reason: 'No conversation exists. User has never sent a message.',
          canSendDirectMessage: false,
          canSendTemplate: true,
          suggestion: 'Use template messages to initiate conversation with this user.',
        },
      });
    }

    const windowStatus = conversation.checkChatWindow();

    res.status(200).json({
      success: true,
      data: {
        ...windowStatus,
        canSendDirectMessage: windowStatus.isOpen,
        canSendTemplate: true,
        conversationId: conversation._id,
        customerPhone: conversation.customerPhone,
        customerName: conversation.customerName,
      },
    });
  } catch (error) {
    logger.error(`Get chat window status error: ${error.message}`);
    next(error);
  }
};

// @desc    Debug - Get recent messages from database
// @route   GET /api/v1/chat/debug/messages?clientId=xxx&limit=10
// @access  Private
export const getRecentMessages = async (req, res, next) => {
  try {
    const { clientId } = req.query;
    const limit = parseInt(req.query.limit) || 10;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const messages = await Message.find({ clientId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('conversationId');

    // Decrypt messages
    const decryptedMessages = messages.map(msg => msg.getDecryptedData());

    const contacts = await Contact.find({ clientId })
      .sort({ createdAt: -1 })
      .limit(limit);

    // Decrypt contacts
    const decryptedContacts = contacts.map(contact => contact.getDecryptedData());

    const conversations = await Conversation.find({ clientId })
      .sort({ createdAt: -1 })
      .limit(limit);

    res.status(200).json({
      success: true,
      data: {
        messages: {
          count: decryptedMessages.length,
          data: decryptedMessages,
        },
        contacts: {
          count: decryptedContacts.length,
          data: decryptedContacts,
        },
        conversations: {
          count: conversations.length,
          data: conversations,
        },
      },
    });
  } catch (error) {
    logger.error(`Get recent messages error: ${error.message}`);
    next(error);
  }
};

// @desc    Get total unread count for a client
// @route   GET /api/v1/chat/conversations/unread-count?clientId=xxx
// @access  Private
export const getUnreadCount = async (req, res, next) => {
  try {
    const { clientId } = req.query;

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

    // Get total unread count
    const totalUnread = await Conversation.aggregate([
      { $match: { clientId: client._id } },
      { $group: { _id: null, total: { $sum: '$unreadCount' } } }
    ]);

    const unreadCount = totalUnread.length > 0 ? totalUnread[0].total : 0;

    res.status(200).json({
      success: true,
      data: {
        unreadCount,
        clientId,
      },
    });
  } catch (error) {
    logger.error(`Get unread count error: ${error.message}`);
    next(error);
  }
};

export default {
  getConversations,
  getConversation,
  getOrCreateConversation,
  getConversationMessages,
  sendTextMessage,
  sendMediaMessage,
  sendTemplateMessage,
  markConversationAsRead,
  archiveConversation,
  unarchiveConversation,
  assignConversation,
  unassignConversation,
  updateConversationState,
  getConversationEvents,
  bulkAssignConversations,
  getMyAssignedConversations,
  getChatStats,
  getChatWindowStatus,
  getRecentMessages,
  getUnreadCount,
  getSavedReplies,
  createSavedReply,
  updateSavedReply,
  deleteSavedReply,
  renderSavedReply,
};

