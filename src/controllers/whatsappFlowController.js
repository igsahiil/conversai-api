import axios from 'axios';
import Client from '../models/Client.js';
import WhatsAppFlow from '../models/WhatsAppFlow.js';
import logger from '../utils/logger.js';

const canManageClient = (user, client) =>
  ['admin', 'super-admin'].includes(user.role) ||
  client.userId.toString() === user._id.toString();

const getAuthorizedClient = async (req, clientId) => {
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

  if (!canManageClient(req.user, client)) {
    const error = new Error('Not authorized to manage WhatsApp Flows for this client');
    error.statusCode = 403;
    throw error;
  }

  if (!client.isWhatsAppConnected()) {
    const error = new Error('WhatsApp Business API is not connected for this client');
    error.statusCode = 400;
    throw error;
  }

  return client;
};

const graphRequest = async (client, config) => {
  const creds = client.getDecryptedWhatsAppCredentials();
  return axios({
    ...config,
    baseURL: `https://graph.facebook.com/${creds.apiVersion}`,
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      'Content-Type': 'application/json',
      ...(config.headers || {}),
    },
  });
};

const normalizeMetaFlow = (flow, clientId) => ({
  clientId,
  whatsappFlowId: flow.id,
  name: flow.name,
  status: flow.status || 'UNKNOWN',
  category: flow.categories?.[0] || flow.category || 'OTHER',
  endpointUri: flow.endpoint_uri || '',
  version: flow.version || null,
  validationErrors: flow.validation_errors || [],
  lastSyncedAt: new Date(),
  metadata: {
    metaRaw: flow,
  },
});

const parseFlowJson = (flowJson) => {
  if (!flowJson) return null;
  if (typeof flowJson === 'string') {
    return JSON.parse(flowJson);
  }
  return flowJson;
};

const handleError = (error, next, res, context) => {
  logger.error(`${context}: ${error.message}`);

  if (error.statusCode) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }

  if (error.response) {
    return res.status(error.response.status || 500).json({
      success: false,
      message: `Meta WhatsApp Flow request failed`,
      error: error.response.data,
    });
  }

  if (error instanceof SyntaxError) {
    return res.status(400).json({
      success: false,
      message: 'flowJson must be valid JSON',
    });
  }

  return next(error);
};

export const getWhatsAppFlows = async (req, res, next) => {
  try {
    const client = await getAuthorizedClient(req, req.query.clientId || req.user.clientId);
    const { status, search } = req.query;

    const query = { clientId: client._id };
    if (status) query.status = status;
    if (search) query.name = { $regex: search, $options: 'i' };

    const flows = await WhatsAppFlow.find(query).sort({ updatedAt: -1 });

    res.status(200).json({
      success: true,
      count: flows.length,
      data: flows,
    });
  } catch (error) {
    handleError(error, next, res, 'Get WhatsApp Flows error');
  }
};

export const getWhatsAppFlow = async (req, res, next) => {
  try {
    const flow = await WhatsAppFlow.findById(req.params.id);
    if (!flow) {
      return res.status(404).json({ success: false, message: 'WhatsApp Flow not found' });
    }

    await getAuthorizedClient(req, flow.clientId);

    res.status(200).json({
      success: true,
      data: flow,
    });
  } catch (error) {
    handleError(error, next, res, 'Get WhatsApp Flow error');
  }
};

export const syncWhatsAppFlows = async (req, res, next) => {
  try {
    const client = await getAuthorizedClient(req, req.body.clientId || req.query.clientId || req.user.clientId);
    const creds = client.getDecryptedWhatsAppCredentials();

    const response = await graphRequest(client, {
      method: 'GET',
      url: `/${creds.businessAccountId}/flows`,
      params: {
        fields: 'id,name,status,categories,validation_errors,endpoint_uri,version',
        limit: 100,
      },
    });

    const metaFlows = response.data.data || [];
    const synced = [];

    for (const metaFlow of metaFlows) {
      const normalized = normalizeMetaFlow(metaFlow, client._id);
      const flow = await WhatsAppFlow.findOneAndUpdate(
        {
          clientId: client._id,
          $or: [{ whatsappFlowId: metaFlow.id }, { name: metaFlow.name }],
        },
        normalized,
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );
      synced.push(flow);
    }

    res.status(200).json({
      success: true,
      message: `Synced ${synced.length} WhatsApp Flow${synced.length === 1 ? '' : 's'}`,
      data: synced,
    });
  } catch (error) {
    handleError(error, next, res, 'Sync WhatsApp Flows error');
  }
};

export const createWhatsAppFlow = async (req, res, next) => {
  try {
    const { clientId, name, category = 'OTHER', endpointUri = '', flowJson } = req.body;
    const client = await getAuthorizedClient(req, clientId || req.user.clientId);
    const parsedFlowJson = parseFlowJson(flowJson);
    const creds = client.getDecryptedWhatsAppCredentials();

    const payload = {
      name,
      categories: [category],
    };
    if (endpointUri) payload.endpoint_uri = endpointUri;
    if (parsedFlowJson) payload.flow_json = parsedFlowJson;

    const response = await graphRequest(client, {
      method: 'POST',
      url: `/${creds.businessAccountId}/flows`,
      data: payload,
    });

    const flow = await WhatsAppFlow.create({
      clientId: client._id,
      whatsappFlowId: response.data.id,
      name,
      category,
      endpointUri,
      flowJson: parsedFlowJson,
      status: response.data.status || 'DRAFT',
      validationErrors: response.data.validation_errors || [],
      metadata: {
        createdBy: req.user._id,
        metaRaw: response.data,
      },
    });

    res.status(201).json({
      success: true,
      message: 'WhatsApp Flow created successfully',
      data: flow,
      meta: response.data,
    });
  } catch (error) {
    handleError(error, next, res, 'Create WhatsApp Flow error');
  }
};

export const updateWhatsAppFlow = async (req, res, next) => {
  try {
    const flow = await WhatsAppFlow.findById(req.params.id);
    if (!flow) {
      return res.status(404).json({ success: false, message: 'WhatsApp Flow not found' });
    }

    const client = await getAuthorizedClient(req, flow.clientId);
    const { name, category, endpointUri, flowJson } = req.body;
    const parsedFlowJson = flowJson !== undefined ? parseFlowJson(flowJson) : flow.flowJson;

    if (flow.whatsappFlowId) {
      const payload = {};
      if (name) payload.name = name;
      if (category) payload.categories = [category];
      if (endpointUri !== undefined) payload.endpoint_uri = endpointUri;
      if (parsedFlowJson) payload.flow_json = parsedFlowJson;

      await graphRequest(client, {
        method: 'POST',
        url: `/${flow.whatsappFlowId}`,
        data: payload,
      });
    }

    if (name) flow.name = name;
    if (category) flow.category = category;
    if (endpointUri !== undefined) flow.endpointUri = endpointUri;
    if (flowJson !== undefined) flow.flowJson = parsedFlowJson;
    flow.metadata.lastModifiedBy = req.user._id;
    await flow.save();

    res.status(200).json({
      success: true,
      message: 'WhatsApp Flow updated successfully',
      data: flow,
    });
  } catch (error) {
    handleError(error, next, res, 'Update WhatsApp Flow error');
  }
};

export const publishWhatsAppFlow = async (req, res, next) => {
  try {
    const flow = await WhatsAppFlow.findById(req.params.id);
    if (!flow) {
      return res.status(404).json({ success: false, message: 'WhatsApp Flow not found' });
    }
    if (!flow.whatsappFlowId) {
      return res.status(400).json({ success: false, message: 'Flow has not been created on Meta yet' });
    }

    const client = await getAuthorizedClient(req, flow.clientId);
    const response = await graphRequest(client, {
      method: 'POST',
      url: `/${flow.whatsappFlowId}/publish`,
      data: {},
    });

    flow.status = response.data.status || 'PUBLISHED';
    flow.publishedAt = new Date();
    flow.validationErrors = response.data.validation_errors || [];
    flow.metadata.metaRaw = response.data;
    await flow.save();

    res.status(200).json({
      success: true,
      message: 'WhatsApp Flow published successfully',
      data: flow,
      meta: response.data,
    });
  } catch (error) {
    handleError(error, next, res, 'Publish WhatsApp Flow error');
  }
};

export const deleteWhatsAppFlow = async (req, res, next) => {
  try {
    const flow = await WhatsAppFlow.findById(req.params.id);
    if (!flow) {
      return res.status(404).json({ success: false, message: 'WhatsApp Flow not found' });
    }

    const client = await getAuthorizedClient(req, flow.clientId);

    if (flow.whatsappFlowId && req.query.meta !== 'false') {
      await graphRequest(client, {
        method: 'DELETE',
        url: `/${flow.whatsappFlowId}`,
      });
    }

    await flow.deleteOne();

    res.status(200).json({
      success: true,
      message: 'WhatsApp Flow deleted successfully',
    });
  } catch (error) {
    handleError(error, next, res, 'Delete WhatsApp Flow error');
  }
};

export default {
  getWhatsAppFlows,
  getWhatsAppFlow,
  syncWhatsAppFlows,
  createWhatsAppFlow,
  updateWhatsAppFlow,
  publishWhatsAppFlow,
  deleteWhatsAppFlow,
};
