import axios from 'axios';
import Client from '../models/Client.js';
import logger from './logger.js';
import { resolveWhatsAppCredentials } from './whatsappCredentials.js';
import { toWhatsAppRecipient } from './phoneNumber.js';

/**
 * Send text message via WhatsApp Cloud API
 */
export async function sendWhatsAppMessage(phoneNumber, message, clientId, options = {}) {
  try {
    const client = await Client.findById(clientId);
    const creds = await resolveWhatsAppCredentials(client, options.phoneNumberId);

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toWhatsAppRecipient(phoneNumber),
      type: 'text',
      text: {
        body: message,
      },
    };

    const response = await axios.post(
      `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/messages`,
      payload,
      {
        headers: {
          'Authorization': `Bearer ${creds.accessToken}`,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      }
    );

    logger.info(`[WhatsApp] Message sent to ${phoneNumber}: ${response.data.messages[0].id}`);
    return response.data;
  } catch (error) {
    logger.error(`[WhatsApp] Send message error: ${error.response?.data || error.message}`);
    throw error;
  }
}

/**
 * Send interactive buttons
 */
export async function sendInteractiveButtons(phoneNumber, bodyText, buttons, clientId, options = {}) {
  try {
    const client = await Client.findById(clientId);
    const creds = await resolveWhatsAppCredentials(client, options.phoneNumberId);

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toWhatsAppRecipient(phoneNumber),
      type: 'interactive',
      interactive: {
        type: 'button',
        body: {
          text: bodyText,
        },
        action: {
          buttons: buttons.map(btn => ({
            type: 'reply',
            reply: {
              id: btn.id,
              title: btn.title,
            },
          })),
        },
      },
    };

    const response = await axios.post(
      `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/messages`,
      payload,
      {
        headers: {
          'Authorization': `Bearer ${creds.accessToken}`,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      }
    );

    logger.info(`[WhatsApp] Interactive buttons sent to ${phoneNumber}`);
    return response.data;
  } catch (error) {
    logger.error(`[WhatsApp] Send buttons error: ${error.response?.data || error.message}`);
    throw error;
  }
}

/**
 * Send interactive list
 */
export async function sendInteractiveList(phoneNumber, bodyText, sections, buttonText, clientId, options = {}) {
  try {
    const client = await Client.findById(clientId);
    const creds = await resolveWhatsAppCredentials(client, options.phoneNumberId);

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toWhatsAppRecipient(phoneNumber),
      type: 'interactive',
      interactive: {
        type: 'list',
        body: {
          text: bodyText,
        },
        action: {
          button: buttonText,
          sections: sections,
        },
      },
    };

    const response = await axios.post(
      `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/messages`,
      payload,
      {
        headers: {
          'Authorization': `Bearer ${creds.accessToken}`,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      }
    );

    logger.info(`[WhatsApp] Interactive list sent to ${phoneNumber}`);
    return response.data;
  } catch (error) {
    logger.error(`[WhatsApp] Send list error: ${error.response?.data || error.message}`);
    throw error;
  }
}

/**
 * Send media message
 */
export async function sendMediaMessage(phoneNumber, mediaType, mediaUrl, caption, clientId, options = {}) {
  try {
    const client = await Client.findById(clientId);
    const creds = await resolveWhatsAppCredentials(client, options.phoneNumberId);

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toWhatsAppRecipient(phoneNumber),
      type: mediaType,
      [mediaType]: {
        link: mediaUrl,
        caption: caption,
      },
    };

    const response = await axios.post(
      `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/messages`,
      payload,
      {
        headers: {
          'Authorization': `Bearer ${creds.accessToken}`,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      }
    );

    logger.info(`[WhatsApp] Media message sent to ${phoneNumber}`);
    return response.data;
  } catch (error) {
    logger.error(`[WhatsApp] Send media error: ${error.response?.data || error.message}`);
    throw error;
  }
}

/**
 * Send native WhatsApp Flow message.
 */
export async function sendWhatsAppFlowMessage(phoneNumber, flow, options, clientId) {
  try {
    const client = await Client.findById(clientId);
    const creds = await resolveWhatsAppCredentials(client, options.phoneNumberId);
    const flowParameters = {};

    if (options.screen) {
      flowParameters.flow_action_payload = {
        screen: options.screen,
        data: options.prefillData || {},
      };
    } else if (options.prefillData && Object.keys(options.prefillData).length > 0) {
      flowParameters.flow_action_payload = {
        data: options.prefillData,
      };
    }

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toWhatsAppRecipient(phoneNumber),
      type: 'interactive',
      interactive: {
        type: 'flow',
        header: options.headerText ? { type: 'text', text: options.headerText } : undefined,
        body: {
          text: options.bodyText || flow.name,
        },
        footer: options.footerText ? { text: options.footerText } : undefined,
        action: {
          name: 'flow',
          parameters: {
            flow_message_version: '3',
            flow_id: flow.whatsappFlowId,
            flow_cta: options.ctaText || 'Open',
            mode: options.mode || 'published',
            flow_action: 'navigate',
            ...flowParameters,
          },
        },
      },
    };

    if (!payload.interactive.header) delete payload.interactive.header;
    if (!payload.interactive.footer) delete payload.interactive.footer;

    const response = await axios.post(
      `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/messages`,
      payload,
      {
        headers: {
          'Authorization': `Bearer ${creds.accessToken}`,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      }
    );

    logger.info(`[WhatsApp] Flow message sent to ${phoneNumber}: ${flow.whatsappFlowId}`);
    return response.data;
  } catch (error) {
    logger.error(`[WhatsApp] Send flow error: ${error.response?.data || error.message}`);
    throw error;
  }
}

