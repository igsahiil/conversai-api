import mongoose from 'mongoose';
import Call from '../models/Call.js';
import CallPermission from '../models/CallPermission.js';
import Conversation from '../models/Conversation.js';
import Client from '../models/Client.js';
import WhatsAppNumber from '../models/WhatsAppNumber.js';
import {
  preAcceptCall as metaPreAcceptCall,
  acceptCall as metaAcceptCall,
  rejectCall as metaRejectCall,
  terminateCall as metaTerminateCall,
  startOutboundCall as metaStartOutboundCall,
  sendCallPermissionRequest,
} from '../services/whatsappCallingService.js';
import {
  emitCallAccepted,
  emitCallClaimed,
  emitCallEnded,
  emitCallPermissionUpdated,
  emitCallQueued,
  emitCallRejected,
  emitCallUpdated,
} from '../services/socketService.js';
import { normalizePhoneNumber } from '../utils/phoneNumber.js';

const activeStatuses = ['queued', 'ringing', 'claimed', 'pre_accepted', 'accepted', 'connecting', 'active'];
const closedStatuses = ['rejected', 'ended', 'failed', 'missed'];

const getClientId = (req) => req.body.clientId || req.query.clientId || req.client?._id;

const getUserId = (req) => req.user?._id || req.user?.id || null;

const isSameUser = (a, b) => a && b && a.toString() === b.toString();

const getCallQuery = (id, clientId) => {
  const base = { clientId };
  if (mongoose.Types.ObjectId.isValid(id)) {
    return { ...base, _id: id };
  }
  return { ...base, callId: id };
};

const requireClient = async (req) => {
  const clientId = getClientId(req);
  if (!clientId) {
    const error = new Error('clientId is required');
    error.statusCode = 400;
    throw error;
  }

  const client = await Client.findById(clientId);
  if (!client) {
    const error = new Error('Client not found');
    error.statusCode = 404;
    throw error;
  }

  return client;
};

const serializeCall = (call) => call?.toObject ? call.toObject() : call;

const handleError = (res, error) => {
  const upstream = error.response?.data;
  return res.status(error.statusCode || error.response?.status || 500).json({
    success: false,
    message: error.message || 'Call action failed',
    error: upstream || error.code || null,
  });
};

const claimForAgent = async (call, userId) => {
  if (!userId) return call;

  if (call.assignedTo && !isSameUser(call.assignedTo, userId)) {
    const error = new Error('This call is already claimed by another agent');
    error.statusCode = 409;
    throw error;
  }

  if (!call.assignedTo) {
    call.assignedTo = userId;
    call.claimedAt = new Date();
    call.status = call.status === 'queued' || call.status === 'ringing' ? 'claimed' : call.status;
    await call.save();
    emitCallClaimed(call.clientId, serializeCall(call));
  }

  return call;
};

export const getQueue = async (req, res) => {
  try {
    const client = await requireClient(req);
    const filter = {
      clientId: client._id,
      status: { $in: activeStatuses },
    };

    if (req.query.phoneNumberId) filter.phoneNumberId = req.query.phoneNumberId;

    const calls = await Call.find(filter)
      .sort({ createdAt: 1 })
      .populate('assignedTo', 'name email')
      .limit(50);

    res.json({ success: true, data: calls });
  } catch (error) {
    handleError(res, error);
  }
};

export const getHistory = async (req, res) => {
  try {
    const client = await requireClient(req);
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const filter = { clientId: client._id };

    if (req.query.status === 'closed') filter.status = { $in: closedStatuses };
    if (req.query.phoneNumberId) filter.phoneNumberId = req.query.phoneNumberId;
    if (req.query.conversationId) filter.conversationId = req.query.conversationId;

    const [calls, total] = await Promise.all([
      Call.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('assignedTo', 'name email'),
      Call.countDocuments(filter),
    ]);

    res.json({ success: true, data: calls, pagination: { page, limit, total } });
  } catch (error) {
    handleError(res, error);
  }
};

export const claimCall = async (req, res) => {
  try {
    const client = await requireClient(req);
    let call = await Call.findOne(getCallQuery(req.params.id, client._id));
    if (!call) return res.status(404).json({ success: false, message: 'Call not found' });

    call = await claimForAgent(call, getUserId(req));
    emitCallUpdated(client._id, serializeCall(call));
    res.json({ success: true, data: call });
  } catch (error) {
    handleError(res, error);
  }
};

export const preAcceptCall = async (req, res) => {
  try {
    const client = await requireClient(req);
    let call = await Call.findOne(getCallQuery(req.params.id, client._id));
    if (!call) return res.status(404).json({ success: false, message: 'Call not found' });

    call = await claimForAgent(call, getUserId(req));
    const meta = await metaPreAcceptCall({
      clientId: client._id,
      phoneNumberId: call.phoneNumberId,
      callId: call.callId,
      sdp: req.body.sdp,
      sdpType: req.body.sdpType,
    });

    call.status = 'pre_accepted';
    call.sdpAnswer = req.body.sdp || call.sdpAnswer;
    call.meta = { ...call.meta, preAcceptResponse: meta };
    await call.save();
    emitCallUpdated(client._id, serializeCall(call));
    res.json({ success: true, data: call, meta });
  } catch (error) {
    handleError(res, error);
  }
};

export const acceptCall = async (req, res) => {
  try {
    const client = await requireClient(req);
    let call = await Call.findOne(getCallQuery(req.params.id, client._id));
    if (!call) return res.status(404).json({ success: false, message: 'Call not found' });

    call = await claimForAgent(call, getUserId(req));
    const meta = await metaAcceptCall({
      clientId: client._id,
      phoneNumberId: call.phoneNumberId,
      callId: call.callId,
      sdp: req.body.sdp,
      sdpType: req.body.sdpType,
    });

    call.status = 'accepted';
    call.acceptedAt = new Date();
    call.sdpAnswer = req.body.sdp || call.sdpAnswer;
    call.meta = { ...call.meta, acceptResponse: meta };
    await call.save();
    emitCallAccepted(client._id, serializeCall(call));
    res.json({ success: true, data: call, meta });
  } catch (error) {
    handleError(res, error);
  }
};

export const rejectCall = async (req, res) => {
  try {
    const client = await requireClient(req);
    let call = await Call.findOne(getCallQuery(req.params.id, client._id));
    if (!call) return res.status(404).json({ success: false, message: 'Call not found' });

    call = await claimForAgent(call, getUserId(req));
    const meta = await metaRejectCall({
      clientId: client._id,
      phoneNumberId: call.phoneNumberId,
      callId: call.callId,
      reason: req.body.reason,
    });

    call.status = 'rejected';
    call.endedAt = new Date();
    call.endReason = req.body.reason || 'agent_rejected';
    call.meta = { ...call.meta, rejectResponse: meta };
    await call.save();
    emitCallRejected(client._id, serializeCall(call));
    res.json({ success: true, data: call, meta });
  } catch (error) {
    handleError(res, error);
  }
};

export const terminateCall = async (req, res) => {
  try {
    const client = await requireClient(req);
    let call = await Call.findOne(getCallQuery(req.params.id, client._id));
    if (!call) return res.status(404).json({ success: false, message: 'Call not found' });

    call = await claimForAgent(call, getUserId(req));
    const meta = await metaTerminateCall({
      clientId: client._id,
      phoneNumberId: call.phoneNumberId,
      callId: call.callId,
      reason: req.body.reason,
    });

    call.status = 'ended';
    call.endedAt = new Date();
    call.endReason = req.body.reason || 'agent_ended';
    call.meta = { ...call.meta, terminateResponse: meta };
    await call.save();
    emitCallEnded(client._id, serializeCall(call));
    res.json({ success: true, data: call, meta });
  } catch (error) {
    handleError(res, error);
  }
};

export const requestOutboundPermission = async (req, res) => {
  try {
    const client = await requireClient(req);
    const phoneNumberId = req.body.phoneNumberId;
    const customerPhone = normalizePhoneNumber(
      req.body.to || req.body.customerPhone || '',
      req.body.countryCode
    );

    if (!phoneNumberId || !customerPhone) {
      return res.status(400).json({
        success: false,
        message: 'phoneNumberId and customer phone are required',
      });
    }

    const meta = await sendCallPermissionRequest({
      clientId: client._id,
      phoneNumberId,
      to: customerPhone,
      message: req.body.message,
    });

    const permission = await CallPermission.findOneAndUpdate(
      { clientId: client._id, phoneNumberId, customerPhone },
      {
        $set: {
          status: 'requested',
          requestedAt: new Date(),
          lastRequestAt: new Date(),
          meta: { requestResponse: meta },
        },
        $inc: { requestCount: 1 },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    emitCallPermissionUpdated(client._id, permission.toObject());
    res.json({ success: true, data: permission, meta });
  } catch (error) {
    handleError(res, error);
  }
};

export const startOutboundCall = async (req, res) => {
  try {
    const client = await requireClient(req);
    const phoneNumberId = req.body.phoneNumberId;
    const customerPhone = normalizePhoneNumber(
      req.body.to || req.body.customerPhone || '',
      req.body.countryCode
    );

    if (!phoneNumberId || !customerPhone) {
      return res.status(400).json({
        success: false,
        message: 'phoneNumberId and customer phone are required',
      });
    }

    const permission = await CallPermission.findOne({ clientId: client._id, phoneNumberId, customerPhone });
    if (!permission?.isGranted()) {
      return res.status(403).json({
        success: false,
        message: 'Call permission is required before starting an outbound WhatsApp call',
        error: { code: 'CALL_PERMISSION_REQUIRED' },
      });
    }

    const meta = await metaStartOutboundCall({
      clientId: client._id,
      phoneNumberId,
      to: customerPhone,
      sdp: req.body.sdp,
      sdpType: req.body.sdpType,
    });

    const callId =
      meta?.calls?.[0]?.id ||
      meta?.call_id ||
      meta?.id ||
      `outbound-${phoneNumberId}-${customerPhone}-${Date.now()}`;

    const conversation = req.body.conversationId
      ? await Conversation.findById(req.body.conversationId)
      : null;

    const call = await Call.create({
      callId,
      clientId: client._id,
      conversationId: conversation?._id || null,
      phoneNumberId,
      customerPhone,
      direction: 'outbound',
      status: 'connecting',
      assignedTo: getUserId(req),
      claimedAt: new Date(),
      sdpOffer: req.body.sdp || null,
      permissionState: permission.status,
      meta: { startResponse: meta },
    });

    emitCallQueued(client._id, call.toObject());
    res.json({ success: true, data: call, meta });
  } catch (error) {
    handleError(res, error);
  }
};

export const getCallingSettings = async (req, res) => {
  try {
    const client = await requireClient(req);
    const number = await WhatsAppNumber.findOne({
      clientId: client._id,
      phoneNumberId: req.params.phoneNumberId,
    });

    if (!number) return res.status(404).json({ success: false, message: 'WhatsApp number not found' });
    res.json({ success: true, data: number.calling || {} });
  } catch (error) {
    handleError(res, error);
  }
};

export const updateCallingSettings = async (req, res) => {
  try {
    const client = await requireClient(req);
    const allowed = ['enabled', 'inboundAllowed', 'outboundAllowed', 'queueAvailable'];
    const calling = {};

    for (const key of allowed) {
      if (typeof req.body[key] === 'boolean') calling[`calling.${key}`] = req.body[key];
    }

    const number = await WhatsAppNumber.findOneAndUpdate(
      { clientId: client._id, phoneNumberId: req.params.phoneNumberId },
      { $set: calling },
      { new: true }
    );

    if (!number) return res.status(404).json({ success: false, message: 'WhatsApp number not found' });
    res.json({ success: true, data: number.calling || {} });
  } catch (error) {
    handleError(res, error);
  }
};

export default {
  getQueue,
  getHistory,
  claimCall,
  preAcceptCall,
  acceptCall,
  rejectCall,
  terminateCall,
  requestOutboundPermission,
  startOutboundCall,
  getCallingSettings,
  updateCallingSettings,
};
