import Client from '../models/Client.js';
import Notification from '../models/Notification.js';
import SupportArticle from '../models/SupportArticle.js';
import SupportAvailability from '../models/SupportAvailability.js';
import SupportCategory from '../models/SupportCategory.js';
import SupportPresetReply from '../models/SupportPresetReply.js';
import SupportRequest from '../models/SupportRequest.js';
import TeamMember from '../models/TeamMember.js';
import User from '../models/User.js';
import { writeAuditLog } from '../services/auditService.js';
import { parseQueryParams, sendCSVResponse } from '../utils/adminUtils.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

const parsePagination = (req) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 20), 100);
  return { page, limit, skip: (page - 1) * limit };
};

const getUserClient = async (req) => {
  if (req.client) return req.client;

  const requestedClientId = req.query.clientId || req.body.clientId;
  if (requestedClientId) {
    const client = await Client.findById(requestedClientId);
    if (!client) {
      const error = new Error('Client not found');
      error.statusCode = 404;
      throw error;
    }
    if (req.user.role === 'super-admin' || client.userId.toString() === req.user._id.toString()) return client;
    const member = await TeamMember.findOne({ clientId: client._id, userId: req.user._id, status: 'accepted' });
    if (member) return client;
  }

  const ownedClient = await Client.findOne({ userId: req.user._id });
  if (ownedClient) return ownedClient;

  const membership = await TeamMember.findOne({ userId: req.user._id, status: 'accepted' }).populate('clientId');
  if (membership?.clientId) return membership.clientId;

  const error = new Error('Client workspace not found for this user');
  error.statusCode = 404;
  throw error;
};

const getAvailabilityState = async (clientId) => {
  const [globalSetting, clientSetting] = await Promise.all([
    SupportAvailability.findOne({ scope: 'global' }),
    clientId ? SupportAvailability.findOne({ scope: 'client', clientId }) : null,
  ]);
  const globalEnabled = globalSetting?.enabled !== false;
  const enabled = clientSetting ? clientSetting.enabled : globalEnabled;
  const message = clientSetting?.message || globalSetting?.message || '';
  return { enabled, message, global: globalSetting, override: clientSetting };
};

const createSystemNotification = async ({ clientId, title, description, link, metadata }) => {
  return Notification.create({
    clientId,
    type: 'system',
    action: 'info',
    title,
    description,
    link,
    metadata,
  });
};

export const getSupportContent = async (req, res, next) => {
  try {
    const [categories, articles, presetReplies] = await Promise.all([
      SupportCategory.find({ isActive: true }).sort({ placement: 1, title: 1 }),
      SupportArticle.find({ isActive: true }).populate('categoryId', 'title').sort({ placement: 1, question: 1 }),
      SupportPresetReply.find({ isActive: true }).populate('categoryId', 'title').sort({ placement: 1, title: 1 }),
    ]);
    send(res, { categories, articles, presetReplies });
  } catch (error) {
    next(error);
  }
};

export const getSupportAvailability = async (req, res, next) => {
  try {
    const client = await getUserClient(req);
    const availability = await getAvailabilityState(client._id);
    send(res, {
      enabled: availability.enabled,
      message: availability.message,
      clientId: client._id,
    });
  } catch (error) {
    next(error);
  }
};

export const listMySupportRequests = async (req, res, next) => {
  try {
    const client = await getUserClient(req);
    const query = { clientId: client._id };
    if (req.query.status) query.status = req.query.status;
    const requests = await SupportRequest.find(query)
      .populate('categoryId', 'title')
      .populate('assignedTo', 'name email phoneNumber')
      .sort({ lastReplyAt: -1 });
    send(res, requests);
  } catch (error) {
    next(error);
  }
};

export const getMySupportRequest = async (req, res, next) => {
  try {
    const client = await getUserClient(req);
    const request = await SupportRequest.findOne({ _id: req.params.id, clientId: client._id })
      .populate('categoryId', 'title')
      .populate('requesterId', 'name email phoneNumber')
      .populate('assignedTo', 'name email phoneNumber');
    if (!request) return res.status(404).json({ success: false, message: 'Support request not found' });
    send(res, request);
  } catch (error) {
    next(error);
  }
};

export const createSupportRequest = async (req, res, next) => {
  try {
    const client = await getUserClient(req);
    const availability = await getAvailabilityState(client._id);
    if (!availability.enabled) {
      return res.status(403).json({
        success: false,
        message: availability.message || 'Agent support is currently unavailable',
      });
    }

    const { categoryId, subject, message, priority = 'normal' } = req.body;
    if (!subject?.trim() || !message?.trim()) {
      return res.status(400).json({ success: false, message: 'Subject and message are required' });
    }

    const request = await SupportRequest.create({
      clientId: client._id,
      requesterId: req.user._id,
      categoryId: categoryId || null,
      subject: subject.trim(),
      message: message.trim(),
      priority,
      lastReplyAt: new Date(),
    });

    await createSystemNotification({
      clientId: client._id,
      title: 'Support request opened',
      description: subject.trim(),
      link: '/admin/support',
      metadata: { supportRequestId: request._id, dedupeKey: `support-open-${request._id}` },
    });

    send(res, await request.populate('categoryId', 'title'), 201);
  } catch (error) {
    next(error);
  }
};

export const addClientReply = async (req, res, next) => {
  try {
    const client = await getUserClient(req);
    const { message } = req.body;
    if (!message?.trim()) return res.status(400).json({ success: false, message: 'Message is required' });

    const request = await SupportRequest.findOne({ _id: req.params.id, clientId: client._id });
    if (!request) return res.status(404).json({ success: false, message: 'Support request not found' });
    if (request.status === 'closed') request.status = 'reopened';

    request.replies.push({
      authorId: req.user._id,
      authorName: req.user.name || req.user.email || req.user.phoneNumber,
      authorRole: 'client',
      message: message.trim(),
    });
    request.lastReplyAt = new Date();
    await request.save();

    await createSystemNotification({
      clientId: client._id,
      title: 'Support request updated',
      description: request.subject,
      link: '/admin/support',
      metadata: { supportRequestId: request._id, dedupeKey: `support-client-reply-${request._id}-${request.replies.length}` },
    });

    send(res, await request.populate('categoryId', 'title'));
  } catch (error) {
    next(error);
  }
};

export const adminListSupportContent = async (req, res, next) => {
  try {
    const [categories, articles, presetReplies] = await Promise.all([
      SupportCategory.find().sort({ placement: 1, title: 1 }),
      SupportArticle.find().populate('categoryId', 'title').sort({ placement: 1, question: 1 }),
      SupportPresetReply.find().populate('categoryId', 'title').sort({ placement: 1, title: 1 }),
    ]);
    send(res, { categories, articles, presetReplies });
  } catch (error) {
    next(error);
  }
};

const contentModels = {
  categories: SupportCategory,
  articles: SupportArticle,
  'preset-replies': SupportPresetReply,
};

export const adminCreateContent = async (req, res, next) => {
  try {
    const Model = contentModels[req.params.type];
    if (!Model) return res.status(404).json({ success: false, message: 'Unknown support content type' });
    const row = await Model.create(req.body);
    await writeAuditLog({ req, action: 'created', resourceType: `support-${req.params.type}`, resourceId: row._id, resourceLabel: row.title || row.question, after: row.toObject() });
    send(res, row, 201);
  } catch (error) {
    next(error);
  }
};

export const adminUpdateContent = async (req, res, next) => {
  try {
    const Model = contentModels[req.params.type];
    if (!Model) return res.status(404).json({ success: false, message: 'Unknown support content type' });
    const before = await Model.findById(req.params.id);
    if (!before) return res.status(404).json({ success: false, message: 'Support content not found' });
    const row = await Model.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    await writeAuditLog({ req, action: 'updated', resourceType: `support-${req.params.type}`, resourceId: row._id, resourceLabel: row.title || row.question, before: before.toObject(), after: row.toObject() });
    send(res, row);
  } catch (error) {
    next(error);
  }
};

export const adminDeleteContent = async (req, res, next) => {
  try {
    const Model = contentModels[req.params.type];
    if (!Model) return res.status(404).json({ success: false, message: 'Unknown support content type' });
    const row = await Model.findByIdAndDelete(req.params.id);
    if (!row) return res.status(404).json({ success: false, message: 'Support content not found' });
    await writeAuditLog({ req, action: 'deleted', resourceType: `support-${req.params.type}`, resourceId: row._id, resourceLabel: row.title || row.question, before: row.toObject() });
    send(res, { deleted: true });
  } catch (error) {
    next(error);
  }
};

export const adminListRequests = async (req, res, next) => {
  try {
    const { query, sort, page, limit, skip } = parseQueryParams(req);
    ['status', 'priority', 'clientId', 'categoryId'].forEach((key) => {
      if (req.query[key]) query[key] = req.query[key];
    });

    if (req.query.search) {
      const searchRegex = { $regex: req.query.search, $options: 'i' };
      const matchingClients = await Client.find({ name: searchRegex }).select('_id');
      const clientIds = matchingClients.map(c => c._id);
      query.$or = [
        { subject: searchRegex },
        { message: searchRegex },
        { clientId: { $in: clientIds } }
      ];
    }

    if (req.query.export === 'csv') {
      const requests = await SupportRequest.find(query)
        .populate('clientId', 'name email phone')
        .populate('requesterId', 'name email phoneNumber')
        .populate('categoryId', 'title')
        .populate('assignedTo', 'name email phoneNumber')
        .sort(sort);

      const csvData = requests.map((r) => ({
        ID: r._id.toString(),
        Subject: r.subject,
        ClientName: r.clientId?.name || '',
        ClientEmail: r.clientId?.email || '',
        RequesterName: r.requesterId?.name || '',
        Category: r.categoryId?.title || 'General',
        Priority: r.priority,
        Status: r.status,
        AssignedTo: r.assignedTo?.name || 'Unassigned',
        LastReplyAt: r.lastReplyAt ? r.lastReplyAt.toISOString() : '',
        CreatedAt: r.createdAt ? r.createdAt.toISOString() : '',
      }));
      return sendCSVResponse(res, csvData, 'support-requests-export');
    }

    const [data, total] = await Promise.all([
      SupportRequest.find(query)
        .populate('clientId', 'name email phone')
        .populate('requesterId', 'name email phoneNumber')
        .populate('categoryId', 'title')
        .populate('assignedTo', 'name email phoneNumber')
        .sort(sort)
        .skip(skip)
        .limit(limit),
      SupportRequest.countDocuments(query),
    ]);
    res.status(200).json({ success: true, count: data.length, total, page, pages: Math.ceil(total / limit), data });
  } catch (error) {
    next(error);
  }
};

export const adminGetRequest = async (req, res, next) => {
  try {
    const request = await SupportRequest.findById(req.params.id)
      .populate('clientId', 'name email phone')
      .populate('requesterId', 'name email phoneNumber')
      .populate('categoryId', 'title')
      .populate('assignedTo', 'name email phoneNumber');
    if (!request) return res.status(404).json({ success: false, message: 'Support request not found' });
    send(res, request);
  } catch (error) {
    next(error);
  }
};

export const adminUpdateRequest = async (req, res, next) => {
  try {
    const request = await SupportRequest.findById(req.params.id);
    if (!request) return res.status(404).json({ success: false, message: 'Support request not found' });
    const before = request.toObject();
    const allowed = ['status', 'priority', 'assignedTo'];
    allowed.forEach((key) => {
      if (req.body[key] !== undefined) request[key] = req.body[key] || null;
    });
    if (request.status === 'closed' && !request.closedAt) request.closedAt = new Date();
    if (request.status !== 'closed') request.closedAt = null;
    await request.save();
    await writeAuditLog({ req, action: 'updated', resourceType: 'support-request', resourceId: request._id, resourceLabel: request.subject, before, after: request.toObject() });
    send(res, await request.populate(['clientId', 'requesterId', 'categoryId', 'assignedTo']));
  } catch (error) {
    next(error);
  }
};

export const adminReplyToRequest = async (req, res, next) => {
  try {
    const { message } = req.body;
    if (!message?.trim()) return res.status(400).json({ success: false, message: 'Message is required' });
    const request = await SupportRequest.findById(req.params.id);
    if (!request) return res.status(404).json({ success: false, message: 'Support request not found' });
    request.replies.push({
      authorId: req.user._id,
      authorName: req.user.name || req.user.email || req.user.phoneNumber,
      authorRole: 'super-admin',
      message: message.trim(),
    });
    if (request.status === 'open' || request.status === 'reopened') request.status = 'in_progress';
    request.lastReplyAt = new Date();
    await request.save();
    await writeAuditLog({ req, action: 'replied', resourceType: 'support-request', resourceId: request._id, resourceLabel: request.subject });
    await createSystemNotification({
      clientId: request.clientId,
      title: 'Support replied',
      description: request.subject,
      link: '/admin/support',
      metadata: { supportRequestId: request._id, dedupeKey: `support-admin-reply-${request._id}-${request.replies.length}` },
    });
    send(res, await request.populate(['clientId', 'requesterId', 'categoryId', 'assignedTo']));
  } catch (error) {
    next(error);
  }
};

export const adminGetAvailability = async (req, res, next) => {
  try {
    const [globalSetting, overrides] = await Promise.all([
      SupportAvailability.findOneAndUpdate(
        { scope: 'global' },
        { $setOnInsert: { scope: 'global', enabled: true } },
        { upsert: true, new: true }
      ),
      SupportAvailability.find({ scope: 'client' }).populate('clientId', 'name email phone').sort({ updatedAt: -1 }),
    ]);
    send(res, { global: globalSetting, overrides });
  } catch (error) {
    next(error);
  }
};

export const adminUpdateAvailability = async (req, res, next) => {
  try {
    const { scope = 'global', clientId, enabled, message } = req.body;
    if (scope === 'client' && !clientId) {
      return res.status(400).json({ success: false, message: 'clientId is required for client overrides' });
    }
    const query = scope === 'global' ? { scope: 'global' } : { scope: 'client', clientId };
    const setting = await SupportAvailability.findOneAndUpdate(
      query,
      { scope, clientId: scope === 'client' ? clientId : null, enabled: enabled !== false, message },
      { upsert: true, new: true, runValidators: true }
    ).populate('clientId', 'name email phone');
    await writeAuditLog({ req, action: 'updated', resourceType: 'support-availability', resourceId: setting._id, resourceLabel: scope, after: setting.toObject() });
    send(res, setting);
  } catch (error) {
    next(error);
  }
};

export const adminDeleteAvailabilityOverride = async (req, res, next) => {
  try {
    const setting = await SupportAvailability.findOneAndDelete({ scope: 'client', clientId: req.params.clientId });
    if (setting) {
      await writeAuditLog({ req, action: 'deleted', resourceType: 'support-availability', resourceId: setting._id, resourceLabel: 'client', before: setting.toObject() });
    }
    send(res, { deleted: true });
  } catch (error) {
    next(error);
  }
};

export const adminListAssignableUsers = async (req, res, next) => {
  try {
    const users = await User.find({ role: 'super-admin', status: 'active' }).select('name email phoneNumber role').sort({ name: 1 });
    send(res, users);
  } catch (error) {
    next(error);
  }
};
