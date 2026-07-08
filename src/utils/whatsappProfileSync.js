import axios from 'axios';
import logger from './logger.js';

/**
 * Fetch contact profile information from WhatsApp Business API
 * Note: WhatsApp Graph API doesn't provide a direct endpoint to fetch user profiles.
 * Profile data comes from webhook payloads when users send messages.
 * This function is kept for potential future API updates.
 * 
 * @param {string} phoneNumber - Contact's phone number
 * @param {string} accessToken - WhatsApp API access token
 * @param {string} apiVersion - WhatsApp API version (e.g., 'v18.0')
 * @param {string} phoneNumberId - Business phone number ID
 * @returns {Object} Contact profile data
 */
export async function fetchWhatsAppProfile(phoneNumber, accessToken, apiVersion, phoneNumberId) {
  try {
    // WhatsApp Graph API doesn't provide a direct endpoint to fetch contact profiles
    // Profile information is only available through webhook payloads
    // This is a limitation of the WhatsApp Business API
    
    logger.warn(`WhatsApp API does not support direct profile fetching for ${phoneNumber}. Profile data comes from webhook payloads.`);
    return null;
  } catch (error) {
    logger.error(`Error in profile fetch attempt for ${phoneNumber}: ${error.message}`);
    return null;
  }
}

/**
 * Download and get media URL from WhatsApp
 * @param {string} mediaId - WhatsApp media ID
 * @param {string} accessToken - WhatsApp API access token
 * @param {string} apiVersion - WhatsApp API version
 * @returns {string} Media URL
 */
export async function getWhatsAppMediaUrl(mediaId, accessToken, apiVersion) {
  try {
    const url = `https://graph.facebook.com/${apiVersion}/${mediaId}`;
    
    const response = await axios.get(url, {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      }
    });

    return response.data.url;
  } catch (error) {
    logger.error(`Error fetching media URL for ${mediaId}: ${error.message}`);
    return null;
  }
}

/**
 * Sync contact profile details from webhook data
 * Note: WhatsApp Graph API doesn't provide endpoints to fetch user profiles directly.
 * Profile data (name, picture) is only available in webhook payloads when users send messages.
 * This function updates contact with any new data from the most recent webhook payload.
 * 
 * @param {Object} contact - Contact document
 * @param {Object} client - Client document with WhatsApp credentials
 * @param {Object} webhookProfileData - Optional profile data from webhook payload
 * @returns {Object} Updated contact
 */
export async function syncContactProfile(contact, client, webhookProfileData = null) {
  try {
    if (!client.isWhatsAppConnected()) {
      logger.warn(`WhatsApp not connected for client ${client._id}`);
      return contact;
    }

    // WhatsApp API limitation: Profile data is only available through webhooks
    // We can only update contact with data provided in webhook payloads
    
    if (!webhookProfileData) {
      logger.info(`No webhook profile data available for ${contact.phoneNumber}. Profile will be updated when user sends a message.`);
      return contact;
    }

    let updated = false;

    // Update profile picture if available from webhook
    if (webhookProfileData.picture && webhookProfileData.picture !== contact.profilePicUrl) {
      contact.profilePicUrl = webhookProfileData.picture;
      updated = true;
      logger.info(`Updated profile picture for ${contact.phoneNumber}`);
    }

    // Update name if available and not already set
    if (webhookProfileData.name && !contact.name) {
      contact.name = webhookProfileData.name;
      updated = true;
      logger.info(`Updated name for ${contact.phoneNumber}: ${webhookProfileData.name}`);
    }

    // Update WhatsApp name in metadata
    if (webhookProfileData.name) {
      if (!contact.metadata) {
        contact.metadata = {};
      }
      contact.metadata.whatsappName = webhookProfileData.name;
      updated = true;
    }

    if (updated) {
      await contact.save();
      logger.info(`Contact profile synced from webhook data for ${contact.phoneNumber}`);
    }

    return contact;
  } catch (error) {
    logger.error(`Error syncing contact profile for ${contact.phoneNumber}: ${error.message}`);
    return contact;
  }
}

/**
 * Batch sync multiple contacts
 * Note: Due to WhatsApp API limitations, this function cannot fetch profiles directly.
 * Contacts are automatically synced when they send messages (via webhook).
 * This function is kept for future API updates or manual data updates.
 * 
 * @param {Array} contacts - Array of contact documents
 * @param {Object} client - Client document
 * @returns {Object} Sync results
 */
export async function batchSyncContacts(contacts, client) {
  const results = {
    total: contacts.length,
    synced: 0,
    failed: 0,
    skipped: contacts.length // All skipped due to API limitation
  };

  logger.info(`Batch sync requested for ${contacts.length} contacts. Note: WhatsApp API does not support direct profile fetching. Profiles are automatically synced when users send messages.`);
  
  // Count contacts that already have profile data
  for (const contact of contacts) {
    if (contact.profilePicUrl || contact.metadata?.whatsappName) {
      results.synced++;
      results.skipped--;
    }
  }

  logger.info(`Batch sync status: ${results.synced} contacts already have profile data, ${results.skipped} contacts will be synced when they send messages`);
  return results;
}

export default {
  fetchWhatsAppProfile,
  getWhatsAppMediaUrl,
  syncContactProfile,
  batchSyncContacts
};
