import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import Client from '../models/Client.js';
import Contact from '../models/Contact.js';
import WhatsAppNumber from '../models/WhatsAppNumber.js';
import WebhookAudit from '../models/WebhookAudit.js';
import Call from '../models/Call.js';
import CallPermission from '../models/CallPermission.js';
import logger from '../utils/logger.js';
import encryptionService from '../utils/encryption.js';
import axios from 'axios';
import {
  emitNewMessage,
  emitMessageStatus,
  emitConversationUpdate,
  emitNewConversation,
  emitCustomerTyping,
  emitContactUpdated,
  emitCallIncoming,
  emitCallQueued,
  emitCallAccepted,
  emitCallRejected,
  emitCallEnded,
  emitCallPermissionUpdated,
  emitCallUpdated,
} from '../services/socketService.js';
import { syncContactProfile } from '../utils/whatsappProfileSync.js';
import flowExecutionEngine from '../services/flowExecutionEngine.js';
import { processMedia } from '../utils/mediaDownloader.js';
import { settleBillingForStatus } from '../services/walletService.js';
import { createNotification } from '../services/notificationService.js';
import aiProviderService from '../services/aiProviderService.js';
import AISetting from '../models/AISetting.js';
import ConversationEvent from '../models/ConversationEvent.js';
import { sendWhatsAppMessage } from '../utils/whatsappSender.js';
import { normalizePhoneNumber } from '../utils/phoneNumber.js';

const safeDecrypt = (value) => {
  if (!value) return '';
  try {
    return value.startsWith('U2FsdGVkX1') ? encryptionService.decrypt(value) : value;
  } catch {
    return '';
  }
};

const isValidWebhookVerifyToken = async (token) => {
  if (!token) return false;
  if (token === process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) return true;

  const clients = await Client.find({
    'whatsappConfig.webhookVerifyToken': { $exists: true, $ne: null },
  }).select('whatsappConfig.webhookVerifyToken');

  return clients.some(
    (client) => safeDecrypt(client.whatsappConfig?.webhookVerifyToken) === token
  );
};

const createWebhookAudit = async ({ body, entry, change }) => {
  try {
    const value = change.value || {};
    const phoneNumberId = value.metadata?.phone_number_id || null;
    const messageIds = (value.messages || []).map((message) => message.id).filter(Boolean);
    const statusIds = (value.statuses || []).map((status) => status.id).filter(Boolean);
    const callIds = (value.calls || []).map((call) => call.id || call.call_id).filter(Boolean);
    const eventTypes = [
      ...(value.messages || []).map((message) => message.type || 'message'),
      ...(value.statuses || []).map((status) => `status:${status.status || 'unknown'}`),
      ...(value.calls || []).map((call) => `call:${call.event || call.status || call.type || 'unknown'}`),
      ...(value.call_permissions || []).map((permission) => `call_permission:${permission.status || 'unknown'}`),
    ];
    const resolved = phoneNumberId
      ? await resolveClientFromPhoneNumberId(phoneNumberId, value.metadata)
      : { client: null };

    return WebhookAudit.create({
      object: body.object,
      entryId: entry.id,
      field: change.field,
      phoneNumberId,
      displayPhoneNumber: value.metadata?.display_phone_number,
      messageIds,
      statusIds: [...statusIds, ...callIds],
      eventTypes,
      clientId: resolved.client?._id || null,
      status: 'received',
      payload: {
        metadata: value.metadata,
        messages: value.messages,
        statuses: value.statuses,
        calls: value.calls,
        callPermissions: value.call_permissions,
      },
    });
  } catch (error) {
    logger.error(`Webhook audit create failed: ${error.message}`);
    return null;
  }
};

const resolveClientFromPhoneNumberId = async (phoneNumberId, metadata = {}) => {
  if (!phoneNumberId) return { client: null, whatsappNumber: null };

  let whatsappNumber = await WhatsAppNumber.findOne({ phoneNumberId });
  if (whatsappNumber) {
    return {
      client: await Client.findById(whatsappNumber.clientId),
      whatsappNumber,
    };
  }

  const legacyClient = await Client.findOne({
    'whatsappConfig.phoneNumberId': phoneNumberId,
  });
  if (legacyClient) {
    return { client: legacyClient, whatsappNumber: null };
  }

  const clients = await Client.find({
    'whatsappConfig.isConnected': true,
    'whatsappConfig.accessToken': { $exists: true, $ne: null },
  }).select('name whatsappConfig');

  for (const candidate of clients) {
    let creds;
    try {
      creds = candidate.getDecryptedWhatsAppCredentials();
    } catch (error) {
      logger.warn(`Could not decrypt WhatsApp credentials for client ${candidate._id}: ${error.message}`);
      continue;
    }

    if (!creds?.accessToken) continue;

    try {
      const response = await axios.get(
        `https://graph.facebook.com/${creds.apiVersion || 'v18.0'}/${phoneNumberId}`,
        {
          params: {
            fields: 'id,display_phone_number,verified_name,quality_rating,code_verification_status,platform_type',
          },
          headers: {
            Authorization: `Bearer ${creds.accessToken}`,
          },
        }
      );

      whatsappNumber = await WhatsAppNumber.findOneAndUpdate(
        { phoneNumberId },
        {
          clientId: candidate._id,
          whatsappBusinessAccountId: creds.businessAccountId,
          phoneNumberId,
          phoneNumber:
            response.data.display_phone_number ||
            metadata.display_phone_number ||
            phoneNumberId,
          name: response.data.verified_name || metadata.display_phone_number || 'WhatsApp Number',
          status: 'active',
          type: 'Business',
          metadata: {
            displayName: response.data.display_phone_number || metadata.display_phone_number,
            verifiedName: response.data.verified_name,
            quality: response.data.quality_rating,
            platformType: response.data.platform_type,
            codeVerificationStatus: response.data.code_verification_status,
          },
          lastSync: new Date(),
        },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );

      logger.info(`Auto-synced webhook phone number ${phoneNumberId} to client ${candidate._id}`);
      return { client: candidate, whatsappNumber };
    } catch (error) {
      logger.warn(
        `Client ${candidate._id} token could not access webhook phone ${phoneNumberId}: ${
          error.response?.data?.error?.message || error.message
        }`
      );
    }
  }

  return { client: null, whatsappNumber: null };
};

// @desc    Verify webhook (GET request from WhatsApp)
// @route   GET /api/v1/webhook
// @access  Public
export const verifyWebhook = async (req, res) => {
  try {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    console.log(mode, token, challenge);
    // Check if mode and token are in the query string
    if (mode && token) {
      // Check the mode and token sent are correct
      if (mode === 'subscribe' && await isValidWebhookVerifyToken(token)) {
        // Respond with 200 OK and challenge token from the request
        logger.info('Webhook verified successfully');
        res.status(200).send(challenge);
      } else {
        // Responds with '403 Forbidden' if verify tokens do not match
        res.sendStatus(403);
      }
    } else {
      res.sendStatus(400);
    }
  } catch (error) {
    logger.error(`Webhook verification error: ${error.message}`);
    res.sendStatus(500);
  }
};

// @desc    Handle incoming webhook events
// @route   POST /api/v1/webhook
// @access  Public
export const handleWebhook = async (req, res) => {
  try {
    const body = req.body;

    // Check if this is a WhatsApp webhook event
    if (body.object === 'whatsapp_business_account') {
      // Iterate through entries
      for (const entry of body.entry) {
        for (const change of entry.changes) {
          const value = change.value;
          const audit = await createWebhookAudit({ body, entry, change });

          try {
            // Handle messages
            if (value.messages && value.messages.length > 0) {
              for (const message of value.messages) {
                await handleIncomingMessage(message, value);
              }
            }

            // Handle message status updates
            if (value.statuses && value.statuses.length > 0) {
              for (const status of value.statuses) {
                await handleMessageStatus(status);
              }
            }

            // Handle WhatsApp Calling API events
            if (value.calls && value.calls.length > 0) {
              for (const call of value.calls) {
                await handleCallWebhook(call, value);
              }
            }

            if (value.call_permissions && value.call_permissions.length > 0) {
              for (const permission of value.call_permissions) {
                await handleCallPermissionWebhook(permission, value);
              }
            }

            // Handle typing indicators
            if (value.messages && value.messages.length > 0) {
              for (const message of value.messages) {
                if (message.type === 'typing') {
                  await handleTypingIndicator(message, value);
                }
              }
            }

            if (audit) {
              audit.status = 'processed';
              await audit.save();
            }
          } catch (changeError) {
            if (audit) {
              audit.status = 'failed';
              audit.error = changeError.message;
              await audit.save();
            }
            throw changeError;
          }
        }
      }

      res.sendStatus(200);
    } else {
      res.sendStatus(404);
    }
  } catch (error) {
    logger.error(`Webhook handler error: ${error.message}`);
    res.sendStatus(500);
  }
};

const mapCallStatus = (call) => {
  const raw = (call.event || call.status || call.type || '').toLowerCase();
  if (['connect', 'incoming', 'offer', 'ringing'].includes(raw)) return 'queued';
  if (['pre_accept', 'pre_accepted'].includes(raw)) return 'pre_accepted';
  if (['accept', 'accepted'].includes(raw)) return 'accepted';
  if (['active', 'connected'].includes(raw)) return 'active';
  if (['reject', 'rejected', 'busy'].includes(raw)) return 'rejected';
  if (['terminate', 'terminated', 'disconnect', 'disconnected', 'ended'].includes(raw)) return 'ended';
  if (['failed', 'error'].includes(raw)) return 'failed';
  if (['missed', 'timeout'].includes(raw)) return 'missed';
  return call.from ? 'queued' : 'connecting';
};

const getCallId = (call) => call.id || call.call_id || call.callId;

const getCallCustomerPhone = (call) =>
  normalizePhoneNumber(call.from || call.customer?.phone || call.customer_phone || call.to || '');

async function findOrCreateCallConversation({ client, phoneNumberId, customerPhone, customerName }) {
  let conversation = await Conversation.findOne({
    clientId: client._id,
    phoneNumberId,
    customerPhone,
  });

  if (!conversation) {
    conversation = await Conversation.create({
      clientId: client._id,
      phoneNumberId,
      customerPhone,
      customerName: customerName || null,
      source: 'whatsapp',
      lastMessageTime: new Date(),
      lastMessagePreview: 'WhatsApp call',
    });
    emitNewConversation(client._id, conversation);
  } else {
    conversation.lastMessageTime = new Date();
    conversation.lastMessagePreview = 'WhatsApp call';
    if (customerName && !conversation.customerName) conversation.customerName = customerName;
    await conversation.save();
    emitConversationUpdate(client._id, conversation);
  }

  return conversation;
}

async function handleCallWebhook(callPayload, value) {
  try {
    const phoneNumberId = value.metadata?.phone_number_id;
    const callId = getCallId(callPayload);
    const customerPhone = getCallCustomerPhone(callPayload);

    if (!phoneNumberId || !callId || !customerPhone) {
      logger.warn(`Skipping call webhook with missing data: ${JSON.stringify(callPayload)}`);
      return;
    }

    const { client } = await resolveClientFromPhoneNumberId(phoneNumberId, value.metadata);
    if (!client) {
      logger.warn(`No client found for call phone number ID: ${phoneNumberId}`);
      return;
    }

    const customerName = callPayload.customer?.name || callPayload.profile?.name || null;
    const conversation = await findOrCreateCallConversation({
      client,
      phoneNumberId,
      customerPhone,
      customerName,
    });
    const nextStatus = mapCallStatus(callPayload);
    const sessionSdp = callPayload.session?.sdp || callPayload.sdp || null;
    const direction = callPayload.from ? 'inbound' : 'outbound';
    const existing = await Call.findOne({ callId });

    const updates = {
      clientId: client._id,
      conversationId: conversation._id,
      phoneNumberId,
      whatsappBusinessAccountId: value.metadata?.whatsapp_business_account_id || value.waba_id || null,
      customerPhone,
      customerName,
      direction: existing?.direction || direction,
      status: nextStatus,
      meta: {
        ...(existing?.meta || {}),
        lastWebhook: callPayload,
      },
    };

    if (sessionSdp && direction === 'inbound') updates.sdpOffer = sessionSdp;
    if (['accepted', 'active'].includes(nextStatus) && !existing?.acceptedAt) updates.acceptedAt = new Date();
    if (['rejected', 'ended', 'failed', 'missed'].includes(nextStatus)) {
      updates.endedAt = new Date();
      updates.endReason = callPayload.reason || callPayload.error?.message || nextStatus;
    }
    if (callPayload.error?.message) updates.errorMessage = callPayload.error.message;

    const call = await Call.findOneAndUpdate(
      { callId },
      { $set: updates, $setOnInsert: { startedAt: new Date() } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    const serialized = call.toObject();
    if (!existing && direction === 'inbound') emitCallIncoming(client._id, serialized);
    if (['queued', 'ringing'].includes(nextStatus)) emitCallQueued(client._id, serialized);
    else if (nextStatus === 'accepted' || nextStatus === 'active') emitCallAccepted(client._id, serialized);
    else if (nextStatus === 'rejected') emitCallRejected(client._id, serialized);
    else if (['ended', 'failed', 'missed'].includes(nextStatus)) emitCallEnded(client._id, serialized);
    else emitCallUpdated(client._id, serialized);
  } catch (error) {
    logger.error(`Call webhook processing error: ${error.message}`);
    throw error;
  }
}

async function handleCallPermissionWebhook(permissionPayload, value) {
  try {
    const phoneNumberId = value.metadata?.phone_number_id;
    const customerPhone = normalizePhoneNumber(
      permissionPayload.from || permissionPayload.customer_phone || permissionPayload.to || ''
    );

    if (!phoneNumberId || !customerPhone) return;

    const { client } = await resolveClientFromPhoneNumberId(phoneNumberId, value.metadata);
    if (!client) return;

    const rawStatus = (permissionPayload.status || permissionPayload.event || '').toLowerCase();
    const status = ['granted', 'denied', 'expired', 'revoked'].includes(rawStatus)
      ? rawStatus
      : 'requested';

    const permission = await CallPermission.findOneAndUpdate(
      { clientId: client._id, phoneNumberId, customerPhone },
      {
        $set: {
          status,
          grantedAt: status === 'granted' ? new Date() : undefined,
          deniedAt: status === 'denied' ? new Date() : undefined,
          expiresAt: permissionPayload.expires_at ? new Date(permissionPayload.expires_at) : undefined,
          meta: { lastWebhook: permissionPayload },
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    emitCallPermissionUpdated(client._id, permission.toObject());
  } catch (error) {
    logger.error(`Call permission webhook processing error: ${error.message}`);
    throw error;
  }
}

// Handle incoming message
async function handleIncomingMessage(whatsappMessage, value) {
  try {
    const phoneNumberId = value.metadata.phone_number_id;
    const from = normalizePhoneNumber(whatsappMessage.from);
    const messageId = whatsappMessage.id;
    const timestamp = whatsappMessage.timestamp;

    // Log the entire webhook payload for debugging media issues
    logger.info(`Webhook payload for message ${messageId}: ${JSON.stringify(whatsappMessage, null, 2)}`);

    const { client } = await resolveClientFromPhoneNumberId(phoneNumberId, value.metadata);

    if (!client) {
      logger.warn(`No client found for phone number ID: ${phoneNumberId}`);
      return;
    }

    // Extract message content based on type
    let content = '';
    let messageType = whatsappMessage.type;
    let mediaData = null;
    let whatsappCreds = null;
    let flowResponseData = null;

    switch (messageType) {
      case 'text':
        content = whatsappMessage.text.body;
        break;

      case 'image':
        content = whatsappMessage.image.caption || 'Image';
        
        // Process media using media ID to fetch URL
        if (!whatsappCreds) whatsappCreds = client.getDecryptedWhatsAppCredentials();
        mediaData = await processMedia(
          whatsappMessage.image,
          whatsappCreds.accessToken,
          whatsappCreds.apiVersion,
          messageId
        );
        
        logger.info(`Processing image message - URL: ${mediaData?.url || 'FAILED'}, Caption: ${whatsappMessage.image.caption}`);
        break;

      case 'video':
        content = whatsappMessage.video.caption || 'Video';
        
        // Process media using media ID to fetch URL
        if (!whatsappCreds) whatsappCreds = client.getDecryptedWhatsAppCredentials();
        mediaData = await processMedia(
          whatsappMessage.video,
          whatsappCreds.accessToken,
          whatsappCreds.apiVersion,
          messageId
        );
        
        logger.info(`Processing video message - URL: ${mediaData?.url || 'FAILED'}, Caption: ${whatsappMessage.video.caption}`);
        break;

      case 'document':
        content = whatsappMessage.document.filename || 'Document';
        
        // Process media using media ID to fetch URL
        if (!whatsappCreds) whatsappCreds = client.getDecryptedWhatsAppCredentials();
        mediaData = await processMedia(
          whatsappMessage.document,
          whatsappCreds.accessToken,
          whatsappCreds.apiVersion,
          messageId
        );
        
        logger.info(`Processing document message - URL: ${mediaData?.url || 'FAILED'}, Filename: ${whatsappMessage.document.filename}`);
        break;

      case 'audio':
        content = 'Audio message';
        
        // Process media using media ID to fetch URL
        if (!whatsappCreds) whatsappCreds = client.getDecryptedWhatsAppCredentials();
        mediaData = await processMedia(
          whatsappMessage.audio,
          whatsappCreds.accessToken,
          whatsappCreds.apiVersion,
          messageId
        );
        
        logger.info(`Processing audio message - URL: ${mediaData?.url || 'FAILED'}`);
        break;

      case 'location':
        content = `Location: ${whatsappMessage.location.latitude}, ${whatsappMessage.location.longitude}`;
        break;

      case 'contacts':
        content = `Contact: ${whatsappMessage.contacts[0].name.formatted_name}`;
        break;

      case 'interactive':
        if (whatsappMessage.interactive.type === 'button_reply') {
          content = whatsappMessage.interactive.button_reply.title;
        } else if (whatsappMessage.interactive.type === 'list_reply') {
          content = whatsappMessage.interactive.list_reply.title;
        } else if (whatsappMessage.interactive.type === 'nfm_reply') {
          const nfmReply = whatsappMessage.interactive.nfm_reply;
          content = nfmReply?.name || 'WhatsApp Flow submitted';
          try {
            flowResponseData = nfmReply?.response_json ? JSON.parse(nfmReply.response_json) : {};
          } catch (parseError) {
            logger.warn(`Failed to parse WhatsApp Flow response JSON: ${parseError.message}`);
            flowResponseData = { raw: nfmReply?.response_json };
          }
        }
        break;

      case 'button':
        content = whatsappMessage.button.text;
        break;

      case 'reaction':
        content = whatsappMessage.reaction.emoji || 'Reaction';
        // Store reaction emoji in media, target message will be in quotedMessageId
        mediaData = {
          emoji: whatsappMessage.reaction.emoji,
        };
        logger.info(`Processing reaction - Emoji: ${whatsappMessage.reaction.emoji}, Target Message: ${whatsappMessage.reaction.message_id}`);
        break;

      default:
        content = `Unsupported message type: ${messageType}`;
    }

    // Get customer profile info from webhook payload
    // Note: WhatsApp only sends name in webhook, NOT profile picture
    const customerName = value.contacts?.[0]?.profile?.name || null;
    const waId = value.contacts?.[0]?.wa_id || null;

    logger.info(`Incoming message from ${from} - Name: ${customerName}, WA ID: ${waId}`);

    // Find or create contact
    let contact = await Contact.findOrCreate(client._id, from, {
      phoneNumberId,
      name: customerName,
      source: 'whatsapp',
      metadata: {
        whatsappName: customerName,
        waId: waId,
      },
    });

    // Update contact's last message time
    await contact.updateLastMessage();

    // Find or create conversation
    let conversation = await Conversation.findOne({
      clientId: client._id,
      phoneNumberId,
      customerPhone: from,
    });

    if (!conversation) {
      conversation = await Conversation.create({
        clientId: client._id,
        phoneNumberId: phoneNumberId,
        customerPhone: from,
        customerName: customerName,
        contactId: contact._id,
        lastMessagePreview: content.substring(0, 100),
        lastMessageTime: new Date(parseInt(timestamp) * 1000),
        lastCustomerMessageAt: new Date(parseInt(timestamp) * 1000),
        pipelineStatus: 'open',
        source: flowResponseData ? 'flow' : 'whatsapp',
        unreadCount: 1,
      });
    } else {
      // Update contactId if not set (for existing conversations)
      if (!conversation.contactId) {
        conversation.contactId = contact._id;
      }
      if (customerName && !conversation.customerName) {
        conversation.customerName = customerName;
      }
      conversation.lastMessagePreview = content.substring(0, 100);
      conversation.lastMessageTime = new Date(parseInt(timestamp) * 1000);
      conversation.lastCustomerMessageAt = new Date(parseInt(timestamp) * 1000);
      conversation.pipelineStatus = conversation.pipelineStatus === 'resolved' ? 'open' : conversation.pipelineStatus;
      if (flowResponseData) conversation.source = 'flow';
      conversation.unreadCount += 1;
      await conversation.save();
    }

    // Open 24-hour chat window when user sends a message
    const windowStatus = await conversation.openChatWindow();
    logger.info(`Chat window opened for ${from}, expires at: ${windowStatus.expiresAt}`);

    // Save message to database
    logger.info(`Saving message with media data: ${JSON.stringify(mediaData)}`);
    
    // Extract quoted message ID if this is a reply or reaction
    const quotedMessageId = whatsappMessage.context?.id || 
                            whatsappMessage.reaction?.message_id || 
                            null;
    if (quotedMessageId) {
      logger.info(`Message references another message: ${quotedMessageId}`);
    }
    
    const messageDoc = await Message.create({
      from: from,
      to: phoneNumberId,
      content: content,
      type: messageType,
      status: 'delivered',
      direction: 'inbound',
      phoneNumberId: phoneNumberId,
      clientId: client._id,
      conversationId: conversation._id,
      whatsappMessageId: messageId,
      quotedMessageId: quotedMessageId,
      media: mediaData,
      metadata: {
        flowResponse: flowResponseData,
        whatsappFlowId: whatsappMessage.interactive?.nfm_reply?.flow_id,
        whatsappFlowName: whatsappMessage.interactive?.nfm_reply?.name,
        interactiveType: whatsappMessage.interactive?.type,
      },
      sentAt: new Date(parseInt(timestamp) * 1000),
      deliveredAt: new Date(parseInt(timestamp) * 1000),
    });

    // Update conversation's last message
    conversation.lastMessageId = messageDoc._id;
    await conversation.save();

    logger.info(`Incoming message saved: ${messageId} from ${from}`);

    await createNotification({
      clientId: client._id,
      type: 'message',
      action: 'received',
      title: `New message from ${customerName || from}`,
      description: content.substring(0, 160),
      link: `/admin/chat?conversation=${conversation._id}`,
      metadata: {
        conversationId: conversation._id,
        messageId: messageDoc._id,
        whatsappMessageId: messageId,
        phoneNumberId,
      },
    });

    // Trigger background media download for media messages
    if (mediaData && mediaData.url && ['image', 'video', 'document', 'audio'].includes(messageType)) {
      logger.info(`Triggering background media download for message: ${messageDoc._id}`);
      downloadMediaInBackground(messageDoc._id, mediaData.url, client);
    }

    // Trigger visual flow execution
    try {
      const interactiveResponse = whatsappMessage.interactive || null;
      const visualFlowResult = flowResponseData
        ? await flowExecutionEngine.handleWhatsAppFlowResponse(from, flowResponseData, interactiveResponse, phoneNumberId)
        : await flowExecutionEngine.executeFlow(from, content, messageType, interactiveResponse, phoneNumberId);
      
      if (visualFlowResult.success) {
        logger.info(`Visual flow executed for ${from}: ${JSON.stringify(visualFlowResult)}`);
      } else {
        logger.info(`No visual flow matched for ${from}: "${content}"`);
        await handleAIAutopilot({
          client,
          conversation,
          inboundMessage: messageDoc,
          content,
          from,
          phoneNumberId,
        });
      }
    } catch (flowError) {
      logger.error(`Flow execution failed: ${flowError.message}`);
      await handleAIAutopilot({
        client,
        conversation,
        inboundMessage: messageDoc,
        content,
        from,
        phoneNumberId,
      });
    }

    // Emit WebSocket events
    try {
      // Populate message for WebSocket emission
      const populatedMessage = await Message.findById(messageDoc._id)
        .populate('clientId', 'name email')
        .populate('conversationId');

      // Decrypt message before emitting
      const decryptedMessage = populatedMessage.getDecryptedData();

      // Get conversation with assignment info
      const populatedConversation = await Conversation.findById(conversation._id)
        .populate('lastMessageId')
        .populate('assignedTo', 'name email');

      // Import socket functions
      const { emitIncomingMessageToClient, emitIncomingMessageToUser } = await import('../services/socketService.js');

      // Check if conversation is assigned to a specific user
      if (populatedConversation.assignedTo) {
        // Emit only to the assigned user
        logger.info(`Emitting message to assigned user: ${populatedConversation.assignedTo._id}`);
        emitIncomingMessageToUser(
          populatedConversation.assignedTo._id.toString(),
          decryptedMessage,
          conversation._id.toString()
        );
      } else {
        // Emit to all connected users from this client (unassigned conversation)
        logger.info(`Emitting message to all client users (unassigned conversation)`);
        emitIncomingMessageToClient(
          client._id.toString(),
          decryptedMessage,
          conversation._id.toString()
        );
      }

      // Emit new message to conversation participants (if they have the conversation open)
      emitNewMessage(conversation._id.toString(), decryptedMessage);
      
      // Emit conversation update to client
      emitConversationUpdate(client._id.toString(), populatedConversation);
    } catch (socketError) {
      logger.error(`WebSocket emission error: ${socketError.message}`);
    }
  } catch (error) {
    logger.error(`Handle incoming message error: ${error.message}`);
  }
}

async function createAIConversationEvent(conversation, title, description, metadata = {}) {
  try {
    await ConversationEvent.create({
      clientId: conversation.clientId,
      conversationId: conversation._id,
      type: 'handoff',
      title,
      description,
      metadata,
    });
  } catch (error) {
    logger.error(`AI conversation event failed: ${error.message}`);
  }
}

async function handleAIAutopilot({ client, conversation, inboundMessage, content, from, phoneNumberId }) {
  try {
    const settings = await AISetting.getOrCreate(client._id);
    if (settings.mode !== 'hybrid' || !settings.autopilot.enabled) return;

    const windowStatus = conversation.checkChatWindow();
    if (!windowStatus.isOpen) {
      await createAIConversationEvent(conversation, 'AI handoff', 'Chat window is closed; AI cannot send a direct reply.', {
        reason: 'chat_window_closed',
      });
      return;
    }

    if (settings.autopilot.blockAssignedChats && conversation.assignedTo) {
      await createAIConversationEvent(conversation, 'AI assist only', 'Conversation is assigned to a human agent.', {
        reason: 'assigned_chat',
      });
      return;
    }

    const existingAutoReplies = await Message.countDocuments({
      conversationId: conversation._id,
      direction: 'outbound',
      'metadata.source': 'ai_autopilot',
    });
    if (existingAutoReplies >= settings.autopilot.maxAutoRepliesPerConversation) {
      await createAIConversationEvent(conversation, 'AI handoff', 'Autopilot reply limit reached for this conversation.', {
        reason: 'reply_limit',
      });
      return;
    }

    const classification = await aiProviderService.classifyIntent({
      clientId: client._id,
      conversationId: conversation._id,
      messageId: inboundMessage._id,
      message: content,
    });

    const allowed =
      settings.autopilot.allowedIntents.includes(classification.intent) &&
      !settings.autopilot.blockedIntents.includes(classification.intent) &&
      classification.risk === 'low' &&
      classification.confidence >= settings.autopilot.confidenceThreshold;

    if (!allowed) {
      conversation.priority = ['angry', 'negative'].includes(classification.sentiment) ? 'high' : conversation.priority;
      conversation.source = conversation.source || 'whatsapp';
      await conversation.save();
      await createAIConversationEvent(conversation, 'AI handoff recommended', classification.reason || 'AI confidence or risk rules required human review.', {
        classification,
      });
      return;
    }

    const draft = await aiProviderService.generateReply({
      clientId: client._id,
      conversationId: conversation._id,
      messageId: inboundMessage._id,
      message: content,
    });

    const canSendDraft =
      !draft.needsHuman &&
      draft.confidence >= settings.autopilot.confidenceThreshold &&
      (!settings.autopilot.requireKnowledgeMatch || draft.usedKnowledge);

    if (!canSendDraft) {
      await createAIConversationEvent(conversation, 'AI draft needs review', draft.reason || 'AI draft did not pass autopilot rules.', {
        classification,
        draft: { confidence: draft.confidence, usedKnowledge: draft.usedKnowledge },
      });
      return;
    }

    const moderation = await aiProviderService.moderateResponse({
      clientId: client._id,
      conversationId: conversation._id,
      responseText: draft.reply,
    });
    if (!moderation.allowed) {
      await createAIConversationEvent(conversation, 'AI reply blocked', moderation.reason, {
        classification,
        moderation,
      });
      return;
    }

    const whatsappResponse = await sendWhatsAppMessage(from, draft.reply, client._id, { phoneNumberId });
    const messageDoc = await Message.create({
      from: phoneNumberId,
      to: from,
      content: draft.reply,
      type: 'text',
      status: 'sent',
      direction: 'outbound',
      phoneNumberId,
      clientId: client._id,
      conversationId: conversation._id,
      whatsappMessageId: whatsappResponse.messages?.[0]?.id,
      metadata: {
        isBotMessage: true,
        source: 'ai_autopilot',
        ai: {
          provider: draft.provider,
          model: draft.model,
          confidence: draft.confidence,
          classification,
        },
      },
      sentAt: new Date(),
    });

    conversation.lastMessagePreview = draft.reply.substring(0, 100);
    conversation.lastMessageTime = new Date();
    conversation.lastAgentMessageAt = new Date();
    conversation.lastMessageId = messageDoc._id;
    conversation.source = 'webhook';
    await conversation.save();

    await aiProviderService.logInteraction({
      clientId: client._id,
      conversationId: conversation._id,
      messageId: messageDoc._id,
      action: 'autopilot',
      prompt: content,
      response: draft.reply,
      provider: draft.provider,
      model: draft.model,
      confidence: draft.confidence,
      outcome: 'sent',
      metadata: { classification },
    });

    await createAIConversationEvent(conversation, 'AI autopilot replied', `AI sent a ${classification.intent} reply.`, {
      classification,
      confidence: draft.confidence,
    });

    try {
      const populatedMessage = await Message.findById(messageDoc._id)
        .populate('clientId', 'name email')
        .populate('conversationId');
      emitNewMessage(conversation._id.toString(), populatedMessage.getDecryptedData());
      const populatedConversation = await Conversation.findById(conversation._id)
        .populate('lastMessageId')
        .populate('assignedTo', 'name email');
      emitConversationUpdate(client._id.toString(), populatedConversation);
    } catch (socketError) {
      logger.error(`AI autopilot socket emission failed: ${socketError.message}`);
    }
  } catch (error) {
    logger.error(`AI autopilot failed: ${error.message}`);
    await createAIConversationEvent(conversation, 'AI autopilot failed', error.message, {
      reason: 'error',
    });
  }
}

// Handle message status updates
async function handleMessageStatus(status) {
  try {
    const messageId = status.id;
    const statusType = status.status; // sent, delivered, read, failed

    // Log the entire status payload for debugging
    logger.info(`Status webhook payload for message ${messageId}: ${JSON.stringify(status, null, 2)}`);

    // Find message by WhatsApp message ID
    const message = await Message.findOne({ whatsappMessageId: messageId });

    if (!message) {
      logger.warn(`Message not found for status update: ${messageId}`);
      return;
    }

    // Update message status
    switch (statusType) {
      case 'sent':
        await message.markAsSent(messageId);
        break;

      case 'delivered':
        await message.markAsDelivered();
        break;

      case 'read':
        await message.markAsRead();
        break;

      case 'failed':
        const errorMessage = status.errors?.[0]?.message || 'Unknown error';
        const errorCode = status.errors?.[0]?.code || 'UNKNOWN';
        logger.error(`Message failed: ${messageId} - Error: ${errorMessage} (Code: ${errorCode})`);
        logger.error(`Full status payload: ${JSON.stringify(status, null, 2)}`);
        await message.markAsFailed(errorMessage, errorCode);
        break;
    }

    try {
      await settleBillingForStatus({
        whatsappMessageId: messageId,
        status: statusType,
        errorMessage: status.errors?.[0]?.message,
      });
    } catch (billingError) {
      logger.error(`Wallet billing settlement failed for ${messageId}: ${billingError.message}`);
    }

    logger.info(`Message status updated: ${messageId} -> ${statusType}`);

    // Emit WebSocket event for status update
    try {
      if (message.conversationId) {
        const timestamp = statusType === 'sent' ? message.sentAt :
                         statusType === 'delivered' ? message.deliveredAt :
                         statusType === 'read' ? message.readAt :
                         statusType === 'failed' ? message.failedAt : new Date();
        
        emitMessageStatus(
          message.conversationId.toString(),
          message._id.toString(),
          statusType,
          timestamp
        );
      }
    } catch (socketError) {
      logger.error(`WebSocket status emission error: ${socketError.message}`);
    }
  } catch (error) {
    logger.error(`Handle message status error: ${error.message}`);
  }
}

// Handle typing indicator
const handleTypingIndicator = async (message, value) => {
  try {
    const from = normalizePhoneNumber(message.from);
    const phoneNumberId = value.metadata.phone_number_id;

    const { client } = await resolveClientFromPhoneNumberId(phoneNumberId, value.metadata);

    if (!client) {
      logger.warn(`Client not found for phone number ID: ${phoneNumberId}`);
      return;
    }

    // Find conversation
    const conversation = await Conversation.findOne({
      clientId: client._id,
      phoneNumberId,
      customerPhone: from,
    });

    if (!conversation) {
      logger.warn(`Conversation not found for customer: ${from}`);
      return;
    }

    // Emit typing indicator via WebSocket
    emitCustomerTyping(conversation._id.toString(), true);

    logger.info(`Customer typing indicator received for conversation: ${conversation._id}`);

    // Auto-stop typing after 3 seconds (WhatsApp typing indicators are temporary)
    setTimeout(() => {
      emitCustomerTyping(conversation._id.toString(), false);
    }, 3000);

  } catch (error) {
    logger.error(`Handle typing indicator error: ${error.message}`);
  }
};

/**
 * Download media in background after message is received
 * This runs asynchronously without blocking the webhook response
 */
const downloadMediaInBackground = async (messageId, mediaUrl, client) => {
  try {
    logger.info(`Background media download started for message: ${messageId}`);
    
    // Dynamic import to avoid circular dependencies
    const { default: axios } = await import('axios');
    const { default: Message } = await import('../models/Message.js');
    const fs = await import('fs');
    const path = await import('path');
    
    // Use default exports properly
    const fsModule = fs.default || fs;
    const pathModule = path.default || path;
    
    const MEDIA_DIR = pathModule.join(process.cwd(), 'public', 'media');
    
    // Ensure media directory exists
    if (!fsModule.existsSync(MEDIA_DIR)) {
      fsModule.mkdirSync(MEDIA_DIR, { recursive: true });
      logger.info(`Created media directory: ${MEDIA_DIR}`);
    }
    
    // Get WhatsApp credentials
    const whatsappCreds = client.getDecryptedWhatsAppCredentials();
    
    // Generate filename - sanitize messageId to remove special characters
    const safeMessageId = messageId.toString().replace(/[^a-zA-Z0-9]/g, '_');
    const timestamp = Date.now();
    const extension = getExtensionFromMimeType(mediaUrl);
    const filename = `${safeMessageId}_${timestamp}.${extension}`;
    const filePath = pathModule.join(MEDIA_DIR, filename);
    
    logger.info(`Downloading media from: ${mediaUrl} to: ${filePath}`);
    
    // Download media
    const response = await axios.get(mediaUrl, {
      headers: {
        'Authorization': `Bearer ${whatsappCreds.accessToken}`,
      },
      responseType: 'arraybuffer',
      timeout: 60000,
    });
    
    // Get actual MIME type from response headers
    const contentType = response.headers['content-type'] || 'application/octet-stream';
    const actualExtension = getExtensionFromMimeType(contentType, mediaUrl);
    
    logger.info(`Media downloaded: ${response.data.length} bytes, type: ${contentType}, extension: ${actualExtension}`);
    
    // Update filename with correct extension
    const finalFilename = `${safeMessageId}_${timestamp}.${actualExtension}`;
    const finalFilePath = pathModule.join(MEDIA_DIR, finalFilename);
    
    // Save file
    fsModule.writeFileSync(finalFilePath, Buffer.from(response.data));
    
    // Update message with local media URL
    const baseUrl = process.env.BASE_URL || `http://localhost:${process.env.PORT || 5000}`;
    const localMediaUrl = `${baseUrl}/media/${finalFilename}`;
    
    logger.info(`Updating message ${messageId} with localMediaUrl: ${localMediaUrl}`);
    
    // Update message with local media URL
    const updatedMessage = await Message.findByIdAndUpdate(messageId, {
      $set: {
        'metadata.localMediaUrl': localMediaUrl,
        'metadata.localMediaPath': finalFilePath,
        'metadata.localMediaSavedAt': new Date(),
      },
    }, { new: true });
    
    if (updatedMessage) {
      logger.info(`✅ Database updated successfully for message: ${messageId}`);
      logger.info(`   LocalMediaUrl in DB: ${updatedMessage.metadata?.localMediaUrl}`);
    } else {
      logger.error(`❌ Failed to update message - message not found: ${messageId}`);
    }
  } catch (error) {
    logger.error(`Background media download failed for message ${messageId}: ${error.message}`);
    if (error.stack) {
      logger.error(`Stack trace: ${error.stack}`);
    }
  }
};

/**
 * Get file extension from media URL or content type
 */
const getExtensionFromMimeType = (contentType, url = '') => {
  // Remove charset if present (e.g., "image/jpeg; charset=utf-8" -> "image/jpeg")
  const mimeType = (contentType || '').toLowerCase().split(';')[0].trim();
  const urlLower = url.toLowerCase();
  
  const mimeToExt = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/bmp': 'bmp',
    'image/svg+xml': 'svg',
    'video/mp4': 'mp4',
    'video/3gpp': '3gp',
    'video/quicktime': 'mov',
    'video/avi': 'avi',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
    'audio/webm': 'weba',
    'audio/amr': 'amr',
    'application/pdf': 'pdf',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'text/plain': 'txt',
    'text/csv': 'csv',
    'application/zip': 'zip',
    'application/gzip': 'gz',
  };
  
  // First try to match from content-type
  if (mimeToExt[mimeType]) {
    return mimeToExt[mimeType];
  }
  
  // Fallback to URL detection
  if (urlLower.includes('.jpg') || urlLower.includes('.jpeg')) return 'jpg';
  if (urlLower.includes('.png')) return 'png';
  if (urlLower.includes('.gif')) return 'gif';
  if (urlLower.includes('.webp')) return 'webp';
  if (urlLower.includes('.pdf')) return 'pdf';
  if (urlLower.includes('.mp4')) return 'mp4';
  if (urlLower.includes('.mp3')) return 'mp3';
  
  // Default based on broad type
  if (mimeType.startsWith('image/')) return 'jpg';
  if (mimeType.startsWith('video/')) return 'mp4';
  if (mimeType.startsWith('audio/')) return 'mp3';
  
  return 'bin';
};

export default {
  verifyWebhook,
  handleWebhook,
};
