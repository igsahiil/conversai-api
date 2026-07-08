import axios from 'axios';
import Client from '../models/Client.js';
import { resolveWhatsAppCredentials } from '../utils/whatsappCredentials.js';
import { toWhatsAppRecipient } from '../utils/phoneNumber.js';

const graphBaseUrl = 'https://graph.facebook.com';

const getApiVersion = (credentials) =>
  credentials?.apiVersion || process.env.WHATSAPP_API_VERSION || 'v20.0';

const resolveCallCredentials = async (clientId, phoneNumberId) => {
  const client = await Client.findById(clientId).select('+whatsapp.accessToken');
  if (!client) {
    const error = new Error('Client not found');
    error.statusCode = 404;
    throw error;
  }

  const credentials = await resolveWhatsAppCredentials(client, phoneNumberId);
  if (!credentials?.accessToken || !credentials?.phoneNumberId) {
    const error = new Error('WhatsApp credentials are not configured for this number');
    error.statusCode = 400;
    throw error;
  }

  return { client, credentials };
};

const graphPost = async ({ credentials, path, payload }) => {
  const apiVersion = getApiVersion(credentials);
  const response = await axios.post(`${graphBaseUrl}/${apiVersion}/${path}`, payload, {
    headers: {
      Authorization: `Bearer ${credentials.accessToken}`,
      'Content-Type': 'application/json',
    },
  });
  return response.data;
};

const callAction = async ({ clientId, phoneNumberId, action, callId, to, sdp, sdpType, extra = {} }) => {
  const { credentials } = await resolveCallCredentials(clientId, phoneNumberId);
  const payload = {
    messaging_product: 'whatsapp',
    action,
    ...extra,
  };

  if (callId) payload.call_id = callId;
  if (to) payload.to = toWhatsAppRecipient(to);
  if (sdp) {
    payload.session = {
      sdp_type: sdpType || 'answer',
      sdp,
    };
  }

  return graphPost({
    credentials,
    path: `${credentials.phoneNumberId}/calls`,
    payload,
  });
};

export const preAcceptCall = (params) =>
  callAction({ ...params, action: 'pre_accept', sdpType: params.sdpType || 'answer' });

export const acceptCall = (params) =>
  callAction({ ...params, action: 'accept', sdpType: params.sdpType || 'answer' });

export const rejectCall = (params) =>
  callAction({ ...params, action: 'reject', extra: { reason: params.reason || 'busy' } });

export const terminateCall = (params) =>
  callAction({ ...params, action: 'terminate', extra: { reason: params.reason || 'agent_ended' } });

export const startOutboundCall = (params) =>
  callAction({ ...params, action: 'connect', sdpType: params.sdpType || 'offer' });

export const sendCallPermissionRequest = async ({
  clientId,
  phoneNumberId,
  to,
  message = 'Can we call you on WhatsApp?',
}) => {
  const { credentials } = await resolveCallCredentials(clientId, phoneNumberId);
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toWhatsAppRecipient(to),
    type: 'interactive',
    interactive: {
      type: 'call_permission_request',
      body: { text: message },
    },
  };

  return graphPost({
    credentials,
    path: `${credentials.phoneNumberId}/messages`,
    payload,
  });
};

export default {
  preAcceptCall,
  acceptCall,
  rejectCall,
  terminateCall,
  startOutboundCall,
  sendCallPermissionRequest,
};
