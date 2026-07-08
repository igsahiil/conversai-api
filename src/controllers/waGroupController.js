import WaGroup from '../models/WaGroup.js';
import Client from '../models/Client.js';
import logger from '../utils/logger.js';
import axios from 'axios';
import { resolveWhatsAppCredentials } from '../utils/whatsappCredentials.js';

const GRAPH_API_BASE = 'https://graph.facebook.com';

const getApiConfig = async (client, requestedPhoneNumberId = null) => {
  const creds = await resolveWhatsAppCredentials(client, requestedPhoneNumberId);
  if (!creds) throw new Error('WhatsApp not connected for this client');
  return {
    version: creds.apiVersion || 'v18.0',
    accessToken: creds.accessToken,
    phoneNumberId: creds.phoneNumberId,
  };
};

const getAuthHeader = (accessToken) => ({
  Authorization: `Bearer ${accessToken}`,
  'Content-Type': 'application/json',
});

const handleMetaError = (error, res, context) => {
  const metaError = error.response?.data?.error;
  const status = error.response?.status || 500;
  logger.error(`${context}: ${error.message}`, { metaError });
  if (metaError) {
    return res.status(status).json({
      success: false,
      message: metaError.message || 'Meta API error',
      error: {
        code: metaError.code,
        type: metaError.type,
        fbtrace_id: metaError.fbtrace_id,
        details: metaError.error_data,
      },
    });
  }
  return null;
};

// @desc    Create a new WhatsApp group
// @route   POST /api/v1/wa-groups
// @access  Private
export const createWaGroup = async (req, res, next) => {
  try {
    const { clientId, subject, participants } = req.body;

    if (!clientId || !subject) {
      return res.status(400).json({
        success: false,
        message: 'clientId and subject are required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({ success: false, message: 'Client not found' });
    }

    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken, phoneNumberId } = await getApiConfig(client);

    const payload = {
      messaging_product: 'whatsapp',
      subject,
      participants: participants?.map((p) => ({ user: p })) || [],
    };

    const response = await axios.post(
      `${GRAPH_API_BASE}/${version}/${phoneNumberId}/groups`,
      payload,
      { headers: getAuthHeader(accessToken) }
    );

    const waGroupId = response.data.id;

    const waGroup = await WaGroup.create({
      clientId,
      phoneNumberId,
      waGroupId,
      subject,
      participants: participants?.map((p) => ({ waId: p })) || [],
      participantCount: participants?.length || 0,
      status: 'active',
      metadata: {
        createdBy: req.user._id,
        lastSyncedAt: new Date(),
      },
    });

    logger.info(`WA group created: ${subject} (${waGroupId})`);

    res.status(201).json({
      success: true,
      message: 'WhatsApp group created successfully',
      data: waGroup,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Create WA group')) return;
    next(error);
  }
};

// @desc    Get all WhatsApp groups for a client
// @route   GET /api/v1/wa-groups?clientId=xxx
// @access  Private
export const getWaGroups = async (req, res, next) => {
  try {
    const { clientId, status, search } = req.query;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    if (!clientId) {
      return res.status(400).json({ success: false, message: 'clientId is required' });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({ success: false, message: 'Client not found' });
    }

    const query = { clientId };
    if (status) query.status = status;
    if (search) {
      query.$or = [
        { subject: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
      ];
    }

    const groups = await WaGroup.find(query)
      .populate('metadata.createdBy', 'name email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await WaGroup.countDocuments(query);

    res.status(200).json({
      success: true,
      count: groups.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: groups,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Get WA groups')) return;
    next(error);
  }
};

// @desc    Get single WhatsApp group (synced from Meta API)
// @route   GET /api/v1/wa-groups/:id
// @access  Private
export const getWaGroup = async (req, res, next) => {
  try {
    const waGroup = await WaGroup.findById(req.params.id).populate('metadata.createdBy', 'name email');
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    res.status(200).json({ success: true, data: waGroup });
  } catch (error) {
    if (handleMetaError(error, res, 'Get WA group')) return;
    next(error);
  }
};

// @desc    Sync a WhatsApp group from Meta API into the DB
// @route   POST /api/v1/wa-groups/:id/sync
// @access  Private
export const syncWaGroup = async (req, res, next) => {
  try {
    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken } = await getApiConfig(client);

    const response = await axios.get(
      `${GRAPH_API_BASE}/${version}/${waGroup.waGroupId}`,
      {
        params: { fields: 'id,subject,description,participants,admins,created_time,icon' },
        headers: getAuthHeader(accessToken),
      }
    );

    const data = response.data;

    waGroup.subject = data.subject || waGroup.subject;
    waGroup.description = data.description || waGroup.description;
    waGroup.iconUrl = data.icon || waGroup.iconUrl;
    waGroup.creationTime = data.created_time ? new Date(data.created_time * 1000) : waGroup.creationTime;

    if (data.participants?.data) {
      const admins = new Set((data.admins?.data || []).map((a) => a.wa_id));
      waGroup.participants = data.participants.data.map((p) => ({
        waId: p.wa_id,
        name: p.name || '',
        isAdmin: admins.has(p.wa_id),
        isSuperAdmin: false,
      }));
      waGroup.participantCount = waGroup.participants.length;
    }

    waGroup.metadata.lastSyncedAt = new Date();
    await waGroup.save();

    logger.info(`WA group synced: ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'WhatsApp group synced successfully',
      data: waGroup,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Sync WA group')) return;
    next(error);
  }
};

// @desc    Update WhatsApp group subject / description
// @route   PUT /api/v1/wa-groups/:id
// @access  Private
export const updateWaGroup = async (req, res, next) => {
  try {
    const { subject, description } = req.body;

    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken } = await getApiConfig(client);

    const payload = {};
    if (subject) payload.subject = subject;
    if (description !== undefined) payload.description = description;

    await axios.patch(
      `${GRAPH_API_BASE}/${version}/${waGroup.waGroupId}`,
      payload,
      { headers: getAuthHeader(accessToken) }
    );

    if (subject) waGroup.subject = subject;
    if (description !== undefined) waGroup.description = description;
    await waGroup.save();

    logger.info(`WA group updated: ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'WhatsApp group updated successfully',
      data: waGroup,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Update WA group')) return;
    next(error);
  }
};

// @desc    Delete (leave or destroy) a WhatsApp group
// @route   DELETE /api/v1/wa-groups/:id
// @access  Private
export const deleteWaGroup = async (req, res, next) => {
  try {
    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken } = await getApiConfig(client);

    await axios.delete(
      `${GRAPH_API_BASE}/${version}/${waGroup.waGroupId}`,
      { headers: getAuthHeader(accessToken) }
    );

    waGroup.status = 'deleted';
    await waGroup.save();

    logger.info(`WA group deleted: ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'WhatsApp group deleted successfully',
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Delete WA group')) return;
    next(error);
  }
};

// @desc    Get participants of a WhatsApp group
// @route   GET /api/v1/wa-groups/:id/participants
// @access  Private
export const getParticipants = async (req, res, next) => {
  try {
    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken } = await getApiConfig(client);

    const response = await axios.get(
      `${GRAPH_API_BASE}/${version}/${waGroup.waGroupId}/participants`,
      { headers: getAuthHeader(accessToken) }
    );

    res.status(200).json({
      success: true,
      data: response.data,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Get participants')) return;
    next(error);
  }
};

// @desc    Add participants to a WhatsApp group
// @route   POST /api/v1/wa-groups/:id/participants
// @access  Private
export const addParticipants = async (req, res, next) => {
  try {
    const { participants } = req.body;

    if (!participants || !Array.isArray(participants) || participants.length === 0) {
      return res.status(400).json({ success: false, message: 'participants array is required' });
    }

    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken } = await getApiConfig(client);

    const response = await axios.post(
      `${GRAPH_API_BASE}/${version}/${waGroup.waGroupId}/participants`,
      { participants: participants.map((p) => ({ user: p })) },
      { headers: getAuthHeader(accessToken) }
    );

    // Update local DB
    const existingIds = new Set(waGroup.participants.map((p) => p.waId));
    for (const p of participants) {
      if (!existingIds.has(p)) {
        waGroup.participants.push({ waId: p });
      }
    }
    waGroup.participantCount = waGroup.participants.length;
    await waGroup.save();

    logger.info(`Participants added to WA group ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'Participants added successfully',
      data: response.data,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Add participants')) return;
    next(error);
  }
};

// @desc    Remove participants from a WhatsApp group
// @route   DELETE /api/v1/wa-groups/:id/participants
// @access  Private
export const removeParticipants = async (req, res, next) => {
  try {
    const { participants } = req.body;

    if (!participants || !Array.isArray(participants) || participants.length === 0) {
      return res.status(400).json({ success: false, message: 'participants array is required' });
    }

    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken } = await getApiConfig(client);

    const response = await axios.delete(
      `${GRAPH_API_BASE}/${version}/${waGroup.waGroupId}/participants`,
      {
        data: { participants: participants.map((p) => ({ user: p })) },
        headers: getAuthHeader(accessToken),
      }
    );

    // Update local DB
    const toRemove = new Set(participants);
    waGroup.participants = waGroup.participants.filter((p) => !toRemove.has(p.waId));
    waGroup.participantCount = waGroup.participants.length;
    await waGroup.save();

    logger.info(`Participants removed from WA group ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'Participants removed successfully',
      data: response.data,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Remove participants')) return;
    next(error);
  }
};

// @desc    Promote participants to admin
// @route   POST /api/v1/wa-groups/:id/admins
// @access  Private
export const promoteAdmins = async (req, res, next) => {
  try {
    const { participants } = req.body;

    if (!participants || !Array.isArray(participants) || participants.length === 0) {
      return res.status(400).json({ success: false, message: 'participants array is required' });
    }

    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken } = await getApiConfig(client);

    const response = await axios.post(
      `${GRAPH_API_BASE}/${version}/${waGroup.waGroupId}/admins`,
      { participants: participants.map((p) => ({ user: p })) },
      { headers: getAuthHeader(accessToken) }
    );

    // Update local DB
    const toPromote = new Set(participants);
    waGroup.participants = waGroup.participants.map((p) =>
      toPromote.has(p.waId) ? { ...p, isAdmin: true } : p
    );
    await waGroup.save();

    logger.info(`Admins promoted in WA group ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'Participants promoted to admin successfully',
      data: response.data,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Promote admins')) return;
    next(error);
  }
};

// @desc    Demote admins to participants
// @route   DELETE /api/v1/wa-groups/:id/admins
// @access  Private
export const demoteAdmins = async (req, res, next) => {
  try {
    const { participants } = req.body;

    if (!participants || !Array.isArray(participants) || participants.length === 0) {
      return res.status(400).json({ success: false, message: 'participants array is required' });
    }

    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken } = await getApiConfig(client);

    const response = await axios.delete(
      `${GRAPH_API_BASE}/${version}/${waGroup.waGroupId}/admins`,
      {
        data: { participants: participants.map((p) => ({ user: p })) },
        headers: getAuthHeader(accessToken),
      }
    );

    // Update local DB
    const toDemote = new Set(participants);
    waGroup.participants = waGroup.participants.map((p) =>
      toDemote.has(p.waId) ? { ...p, isAdmin: false } : p
    );
    await waGroup.save();

    logger.info(`Admins demoted in WA group ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'Admins demoted successfully',
      data: response.data,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Demote admins')) return;
    next(error);
  }
};

// @desc    Send a text message to a WhatsApp group
// @route   POST /api/v1/wa-groups/:id/messages/text
// @access  Private
export const sendTextMessage = async (req, res, next) => {
  try {
    const { text, previewUrl, phoneNumberId: requestedPhoneNumberId } = req.body;

    if (!text) {
      return res.status(400).json({ success: false, message: 'text is required' });
    }

    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    if (waGroup.status !== 'active') {
      return res.status(400).json({ success: false, message: 'Group is not active' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken, phoneNumberId } = await getApiConfig(client, requestedPhoneNumberId);

    const response = await axios.post(
      `${GRAPH_API_BASE}/${version}/${phoneNumberId}/messages`,
      {
        messaging_product: 'whatsapp',
        to: waGroup.waGroupId,
        type: 'text',
        text: {
          body: text,
          preview_url: previewUrl || false,
        },
      },
      { headers: getAuthHeader(accessToken) }
    );

    waGroup.lastMessageAt = new Date();
    await waGroup.save();

    logger.info(`Text message sent to WA group ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'Text message sent to group',
      data: response.data,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Send text to WA group')) return;
    next(error);
  }
};

// @desc    Send a template message to a WhatsApp group
// @route   POST /api/v1/wa-groups/:id/messages/template
// @access  Private
export const sendTemplateMessage = async (req, res, next) => {
  try {
    const { templateName, language, components, phoneNumberId: requestedPhoneNumberId } = req.body;

    if (!templateName) {
      return res.status(400).json({ success: false, message: 'templateName is required' });
    }

    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    if (waGroup.status !== 'active') {
      return res.status(400).json({ success: false, message: 'Group is not active' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken, phoneNumberId } = await getApiConfig(client, requestedPhoneNumberId);

    const response = await axios.post(
      `${GRAPH_API_BASE}/${version}/${phoneNumberId}/messages`,
      {
        messaging_product: 'whatsapp',
        to: waGroup.waGroupId,
        type: 'template',
        template: {
          name: templateName,
          language: { code: language || 'en_US' },
          components: components || [],
        },
      },
      { headers: getAuthHeader(accessToken) }
    );

    waGroup.lastMessageAt = new Date();
    await waGroup.save();

    logger.info(`Template message sent to WA group ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'Template message sent to group',
      data: response.data,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Send template to WA group')) return;
    next(error);
  }
};

// @desc    Send a media message to a WhatsApp group
// @route   POST /api/v1/wa-groups/:id/messages/media
// @access  Private
export const sendMediaMessage = async (req, res, next) => {
  try {
    const { mediaType, mediaUrl, caption, filename, phoneNumberId: requestedPhoneNumberId } = req.body;

    const validTypes = ['image', 'video', 'audio', 'document', 'sticker'];
    if (!mediaType || !validTypes.includes(mediaType)) {
      return res.status(400).json({
        success: false,
        message: `mediaType is required and must be one of: ${validTypes.join(', ')}`,
      });
    }

    if (!mediaUrl) {
      return res.status(400).json({ success: false, message: 'mediaUrl is required' });
    }

    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    if (waGroup.status !== 'active') {
      return res.status(400).json({ success: false, message: 'Group is not active' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken, phoneNumberId } = await getApiConfig(client, requestedPhoneNumberId);

    const mediaPayload = { link: mediaUrl };
    if (caption) mediaPayload.caption = caption;
    if (filename && mediaType === 'document') mediaPayload.filename = filename;

    const response = await axios.post(
      `${GRAPH_API_BASE}/${version}/${phoneNumberId}/messages`,
      {
        messaging_product: 'whatsapp',
        to: waGroup.waGroupId,
        type: mediaType,
        [mediaType]: mediaPayload,
      },
      { headers: getAuthHeader(accessToken) }
    );

    waGroup.lastMessageAt = new Date();
    await waGroup.save();

    logger.info(`Media message sent to WA group ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'Media message sent to group',
      data: response.data,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Send media to WA group')) return;
    next(error);
  }
};

// @desc    Get the icon of a WhatsApp group
// @route   GET /api/v1/wa-groups/:id/icon
// @access  Private
export const getGroupIcon = async (req, res, next) => {
  try {
    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken } = await getApiConfig(client);

    const response = await axios.get(
      `${GRAPH_API_BASE}/${version}/${waGroup.waGroupId}/icon`,
      { headers: getAuthHeader(accessToken) }
    );

    res.status(200).json({
      success: true,
      data: response.data,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Get group icon')) return;
    next(error);
  }
};

// @desc    Set the icon of a WhatsApp group
// @route   POST /api/v1/wa-groups/:id/icon
// @access  Private
export const setGroupIcon = async (req, res, next) => {
  try {
    const { iconUrl } = req.body;

    if (!iconUrl) {
      return res.status(400).json({ success: false, message: 'iconUrl is required' });
    }

    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken } = await getApiConfig(client);

    const response = await axios.post(
      `${GRAPH_API_BASE}/${version}/${waGroup.waGroupId}/icon`,
      { url: iconUrl },
      { headers: getAuthHeader(accessToken) }
    );

    waGroup.iconUrl = iconUrl;
    await waGroup.save();

    logger.info(`Group icon set for WA group ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'Group icon updated successfully',
      data: response.data,
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Set group icon')) return;
    next(error);
  }
};

// @desc    Leave a WhatsApp group
// @route   POST /api/v1/wa-groups/:id/leave
// @access  Private
export const leaveWaGroup = async (req, res, next) => {
  try {
    const waGroup = await WaGroup.findById(req.params.id);
    if (!waGroup) {
      return res.status(404).json({ success: false, message: 'WhatsApp group not found' });
    }

    const client = await Client.findById(waGroup.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({ success: false, message: 'WhatsApp not connected for this client' });
    }

    const { version, accessToken } = await getApiConfig(client);

    await axios.post(
      `${GRAPH_API_BASE}/${version}/${waGroup.waGroupId}/leave`,
      {},
      { headers: getAuthHeader(accessToken) }
    );

    waGroup.status = 'left';
    await waGroup.save();

    logger.info(`Left WA group ${waGroup.waGroupId}`);

    res.status(200).json({
      success: true,
      message: 'Left WhatsApp group successfully',
    });
  } catch (error) {
    if (handleMetaError(error, res, 'Leave WA group')) return;
    next(error);
  }
};

export default {
  createWaGroup,
  getWaGroups,
  getWaGroup,
  syncWaGroup,
  updateWaGroup,
  deleteWaGroup,
  getParticipants,
  addParticipants,
  removeParticipants,
  promoteAdmins,
  demoteAdmins,
  sendTextMessage,
  sendTemplateMessage,
  sendMediaMessage,
  getGroupIcon,
  setGroupIcon,
  leaveWaGroup,
};
