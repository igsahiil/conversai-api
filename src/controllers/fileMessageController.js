import FormData from 'form-data';
import axios from 'axios';
import multer from 'multer';
import Client from '../models/Client.js';
import Conversation from '../models/Conversation.js';
import Contact from '../models/Contact.js';
import Message from '../models/Message.js';
import logger from '../utils/logger.js';
import { resolveWhatsAppCredentials } from '../utils/whatsappCredentials.js';
import { normalizePhoneNumber, toWhatsAppRecipient } from '../utils/phoneNumber.js';
import { emitNewMessage, emitConversationUpdate } from '../services/socketService.js';

const getPhoneCandidates = (phone) => {
  const normalized = normalizePhoneNumber(phone);
  return [...new Set([normalized, normalized.replace(/^\+/, ''), phone].filter(Boolean))];
};

// ── Multer: memory storage (file stays in buffer, no disk write) ────────────
const storage = multer.memoryStorage();

export const upload = multer({
  storage,
  limits: { fileSize: 16 * 1024 * 1024 }, // 16 MB — WhatsApp max
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'image/jpeg', 'image/png', 'image/webp', 'image/gif',
      'video/mp4', 'video/3gpp',
      'audio/mpeg', 'audio/ogg', 'audio/aac', 'audio/amr',
      'application/pdf',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
      'application/zip',
    ];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${file.mimetype}`));
    }
  },
});

// ── Derive WhatsApp media type from MIME ─────────────────────────────────────
const getWhatsAppMediaType = (mimetype) => {
  if (mimetype.startsWith('image/')) return 'image';
  if (mimetype.startsWith('video/')) return 'video';
  if (mimetype.startsWith('audio/')) return 'audio';
  return 'document';
};

const getContactDisplayName = (contact) =>
  contact?.name || contact?.metadata?.whatsappName || null;

// ── Upload file buffer to WhatsApp Media API → returns media_id ──────────────
const uploadToWhatsApp = async (fileBuffer, mimetype, originalname, creds) => {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimetype);
  form.append('file', fileBuffer, { filename: originalname, contentType: mimetype });

  const response = await axios.post(
    `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/media`,
    form,
    {
      headers: {
        Authorization: `Bearer ${creds.accessToken}`,
        ...form.getHeaders(),
      },
      timeout: 30000,
    }
  );

  return response.data.id; // media_id
};

// ── POST /api/v1/chat/send/file ───────────────────────────────────────────────
// Body (multipart/form-data):
//   clientId  — required
//   to        — required (phone with country code, e.g. 919876543210)
//   caption   — optional (for image/video)
//   filename  — optional (for document, defaults to original name)
// @access Private
export const sendFileMessage = async (req, res, next) => {
  try {
    const { caption, filename } = req.body;
    const to = normalizePhoneNumber(req.body.to, req.body.countryCode);
    const whatsappTo = toWhatsAppRecipient(to);
    const clientId = req.body.clientId || req.client?._id?.toString();

    if (!to) {
      return res.status(400).json({ success: false, message: 'to is required' });
    }
    if (!clientId && !req.client) {
      return res.status(400).json({ success: false, message: 'clientId is required (or use API key auth)' });
    }

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    // ── Resolve client — use pre-resolved req.client from API key auth if available ──
    const client = req.client || await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({ success: false, message: 'Client not found' });
    }

    // Skip ownership check when authenticated via API key (client already verified)
    if (!req.apiKey && req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp Business API is not connected' });
    }

    // ── Check chat window ─────────────────────────────────────────────────
    const conversation = await Conversation.findOne({
      clientId: client._id,
      phoneNumberId: req.body.phoneNumberId || client.whatsappConfig?.phoneNumberId,
      customerPhone: { $in: getPhoneCandidates(to) },
    });
    if (!conversation) {
      return res.status(403).json({
        success: false,
        message: 'Chat window not open — user has not initiated a conversation.',
        error: { code: 'CHAT_WINDOW_NOT_OPENED', suggestion: 'Use template messages to start the conversation.' },
      });
    }

    const windowStatus = conversation.checkChatWindow();
    if (!windowStatus.isOpen) {
      return res.status(403).json({
        success: false,
        message: 'Chat window is closed. Cannot send messages.',
        error: { code: 'CHAT_WINDOW_CLOSED', reason: windowStatus.reason },
      });
    }

    // ── Upload file to WhatsApp Media API ─────────────────────────────────
    const creds = await resolveWhatsAppCredentials(client, req.body.phoneNumberId || conversation.phoneNumberId);
    const { buffer, mimetype, originalname } = req.file;
    const mediaId = await uploadToWhatsApp(buffer, mimetype, originalname, creds);
    logger.info(`[FileMessage] Uploaded to WhatsApp media API, id=${mediaId}`);

    // ── Build send payload ────────────────────────────────────────────────
    const mediaType = getWhatsAppMediaType(mimetype);
    const mediaPayload = { id: mediaId };

    if (caption && (mediaType === 'image' || mediaType === 'video')) {
      mediaPayload.caption = caption;
    }
    if (mediaType === 'document') {
      mediaPayload.filename = filename || originalname;
    }

    const sendPayload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: whatsappTo,
      type: mediaType,
      [mediaType]: mediaPayload,
    };

    const sendResponse = await axios.post(
      `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/messages`,
      sendPayload,
      {
        headers: {
          Authorization: `Bearer ${creds.accessToken}`,
          'Content-Type': 'application/json',
        },
        timeout: 15000,
      }
    );

    logger.info(`[FileMessage] Sent ${mediaType} to ${to}`);

    // ── Update contact + conversation ─────────────────────────────────────
    const contact = await Contact.findOrCreate(clientId, to, {
      phoneNumberId: creds.phoneNumberId,
      source: 'whatsapp',
    });
    const contactDisplayName = getContactDisplayName(contact);
    await contact.updateLastMessage();

    if (contactDisplayName && !conversation.customerName) {
      conversation.customerName = contactDisplayName;
    }
    if (!conversation.contactId) {
      conversation.contactId = contact._id;
    }
    conversation.lastMessagePreview = `📎 ${mediaType.charAt(0).toUpperCase() + mediaType.slice(1)}: ${filename || originalname}`;
    conversation.lastMessageTime = new Date();

    // ── Persist message ───────────────────────────────────────────────────
    const messageDoc = await Message.create({
      from: creds.phoneNumberId,
      to,
      content: caption || `${mediaType}: ${filename || originalname}`,
      type: mediaType,
      status: 'sent',
      direction: 'outbound',
      phoneNumberId: creds.phoneNumberId,
      clientId,
      conversationId: conversation._id,
      whatsappMessageId: sendResponse.data.messages[0].id,
      media: {
        caption: caption || null,
        filename: filename || originalname,
        mimeType: mimetype,
      },
      sentAt: new Date(),
    });

    conversation.lastMessageId = messageDoc._id;
    await conversation.save();

    // ── WebSocket broadcast ───────────────────────────────────────────────
    try {
      const populated = await Message.findById(messageDoc._id)
        .populate('clientId', 'name email')
        .populate('conversationId');
      emitNewMessage(conversation._id.toString(), populated.getDecryptedData());

      const populatedConv = await Conversation.findById(conversation._id)
        .populate('lastMessageId')
        .populate('assignedTo', 'name email');
      emitConversationUpdate(client._id.toString(), populatedConv);
    } catch (socketErr) {
      logger.error(`[FileMessage] WebSocket error: ${socketErr.message}`);
    }

    return res.status(200).json({
      success: true,
      message: 'File sent successfully',
      data: {
        messageId: messageDoc._id,
        whatsappMessageId: sendResponse.data.messages[0].id,
        conversationId: conversation._id,
        mediaType,
        mediaId,
        filename: filename || originalname,
      },
    });
  } catch (error) {
    logger.error(`[FileMessage] Error: ${error.response?.data ? JSON.stringify(error.response.data) : error.message}`);

    if (error.response) {
      return res.status(error.response.status || 500).json({
        success: false,
        message: 'Failed to send file',
        error: error.response.data,
      });
    }

    next(error);
  }
};

// ── POST /api/v1/chat/send/template ──────────────────────────────────────────
// Overloaded: when a file is attached, uploads it as a document header component.
// Body (multipart/form-data):
//   clientId       — required (or use API key)
//   to             — required
//   templateName   — required
//   languageCode   — optional (default: 'en')
//   bodyParameters — optional, comma-separated strings for body {{1}}, {{2}} ...
//   filename       — optional display name for document
//   file           — optional file (used as document header)
// @access Private
export const sendTemplateWithFile = async (req, res, next) => {
  try {
    const { templateName, languageCode, bodyParameters, filename } = req.body;
    const to = normalizePhoneNumber(req.body.to, req.body.countryCode);
    const whatsappTo = toWhatsAppRecipient(to);
    const clientId = req.body.clientId || req.client?._id?.toString();

    if (!to || !templateName) {
      return res.status(400).json({ success: false, message: 'to and templateName are required' });
    }
    if (!clientId && !req.client) {
      return res.status(400).json({ success: false, message: 'clientId is required (or use API key auth)' });
    }

    // ── Resolve client ────────────────────────────────────────────────────
    const client = req.client || await Client.findById(clientId);
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });

    if (!req.apiKey && req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp Business API is not connected' });
    }

    const creds = await resolveWhatsAppCredentials(client, req.body.phoneNumberId);

    // ── Build template components ─────────────────────────────────────────
    const components = [];

    // Header component — upload file as document if provided
    if (req.file) {
      const { buffer, mimetype, originalname } = req.file;
      const mediaId = await uploadToWhatsApp(buffer, mimetype, originalname, creds);
      logger.info(`[TemplateFile] Uploaded media id=${mediaId}`);

      const mediaType = getWhatsAppMediaType(mimetype);
      const mediaParam = { id: mediaId };
      if (mediaType === 'document') {
        mediaParam.filename = filename || originalname;
      }

      components.push({
        type: 'header',
        parameters: [{ type: mediaType, [mediaType]: mediaParam }],
      });
    }

    // Body component — split comma-separated params or treat as single param
    if (bodyParameters) {
      const params = String(bodyParameters)
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
        .map((text) => ({ type: 'text', text }));

      if (params.length > 0) {
        components.push({ type: 'body', parameters: params });
      }
    }

    // ── Send template via WhatsApp API ────────────────────────────────────
    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: whatsappTo,
      type: 'template',
      template: {
        name: templateName,
        language: { code: languageCode || 'en' },
        components,
      },
    };

    const sendResponse = await axios.post(
      `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/messages`,
      payload,
      {
        headers: { Authorization: `Bearer ${creds.accessToken}`, 'Content-Type': 'application/json' },
        timeout: 15000,
      }
    );

    logger.info(`[TemplateFile] Template '${templateName}' sent to ${to}`);

    // ── Persist contact + conversation + message ──────────────────────────
    const contact = await Contact.findOrCreate(client._id, to, {
      phoneNumberId: creds.phoneNumberId,
      source: 'whatsapp',
    });
    const contactDisplayName = getContactDisplayName(contact);
    await contact.updateLastMessage();

    let conversation = await Conversation.findOne({
      clientId: client._id,
      phoneNumberId: creds.phoneNumberId,
      customerPhone: to,
    });
    if (!conversation) {
      conversation = await Conversation.create({
        clientId: client._id,
        phoneNumberId: creds.phoneNumberId,
        customerPhone: to,
        customerName: contactDisplayName,
        contactId: contact._id,
        lastMessagePreview: `Template: ${templateName}`,
        lastMessageTime: new Date(),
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
    }

    const messageDoc = await Message.create({
      from: creds.phoneNumberId,
      to,
      content: `Template: ${templateName}`,
      type: 'template',
      status: 'sent',
      direction: 'outbound',
      phoneNumberId: creds.phoneNumberId,
      clientId: client._id,
      conversationId: conversation._id,
      whatsappMessageId: sendResponse.data.messages[0].id,
      sentAt: new Date(),
    });

    conversation.lastMessageId = messageDoc._id;
    await conversation.save();

    // ── WebSocket broadcast ───────────────────────────────────────────────
    try {
      const populated = await Message.findById(messageDoc._id)
        .populate('clientId', 'name email')
        .populate('conversationId');
      emitNewMessage(conversation._id.toString(), populated.getDecryptedData());

      const populatedConv = await Conversation.findById(conversation._id)
        .populate('lastMessageId')
        .populate('assignedTo', 'name email');
      emitConversationUpdate(client._id.toString(), populatedConv);
    } catch (socketErr) {
      logger.error(`[TemplateFile] WebSocket error: ${socketErr.message}`);
    }

    return res.status(200).json({
      success: true,
      message: 'Template sent successfully',
      data: {
        messageId: messageDoc._id,
        whatsappMessageId: sendResponse.data.messages[0].id,
        conversationId: conversation._id,
        templateName,
        hasFile: !!req.file,
      },
    });
  } catch (error) {
    logger.error(`[TemplateFile] Error: ${error.response?.data ? JSON.stringify(error.response.data) : error.message}`);
    if (error.response) {
      return res.status(error.response.status || 500).json({
        success: false,
        message: 'Failed to send template',
        error: error.response.data,
      });
    }
    next(error);
  }
};

