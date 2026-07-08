import axios from 'axios';
import logger from './logger.js';

/**
 * Fetch media URL from WhatsApp API using media ID
 * WhatsApp webhooks only provide media IDs, not direct URLs
 */
export async function fetchMediaUrl(mediaId, accessToken, apiVersion = 'v18.0') {
  try {
    if (!mediaId) {
      logger.warn('No media ID provided');
      return null;
    }

    logger.info(`Fetching media URL for media ID: ${mediaId}`);
    
    const url = `https://graph.facebook.com/${apiVersion}/${mediaId}`;
    
    const response = await axios.get(url, {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
      timeout: 30000,
    });

    logger.info(`Media URL fetched successfully: ${response.data.url}`);
    
    return {
      url: response.data.url,
      mimeType: response.data.mime_type,
      fileSize: response.data.file_size,
      sha256: response.data.sha256,
      id: response.data.id,
    };
    
  } catch (error) {
    logger.error(`Failed to fetch media URL for ${mediaId}: ${error.message}`);
    
    if (error.response) {
      logger.error(`Fetch media error: ${error.response.status} ${JSON.stringify(error.response.data)}`);
    }
    
    return null;
  }
}

/**
 * Process media from WhatsApp webhook
 * Extracts media ID, fetches URL, and downloads if needed
 */
export async function processMedia(mediaObject, accessToken, apiVersion = 'v18.0', messageId) {
  try {
    if (!mediaObject) {
      logger.warn('No media object provided');
      return null;
    }

    // Check if media has direct link (rare, but possible)
    if (mediaObject.link) {
      logger.info(`Media has direct link: ${mediaObject.link}`);
      return {
        url: mediaObject.link,
        mimeType: mediaObject.mime_type,
        caption: mediaObject.caption,
        filename: mediaObject.filename,
      };
    }

    // Most common case: media has ID, need to fetch URL
    if (mediaObject.id) {
      logger.info(`Fetching media URL for ID: ${mediaObject.id}`);
      
      const mediaInfo = await fetchMediaUrl(mediaObject.id, accessToken, apiVersion);
      
      if (!mediaInfo) {
        logger.error(`Failed to fetch media URL for ID: ${mediaObject.id}`);
        return null;
      }

      return {
        url: mediaInfo.url,
        mimeType: mediaInfo.mimeType || mediaObject.mime_type,
        caption: mediaObject.caption,
        filename: mediaObject.filename,
        size: mediaInfo.fileSize,
        sha256: mediaInfo.sha256,
        mediaId: mediaObject.id,
      };
    }

    logger.error(`Media object has neither link nor id: ${JSON.stringify(mediaObject)}`);
    return null;
    
  } catch (error) {
    logger.error(`Error processing media: ${error.message}`);
    return null;
  }
}
export async function downloadAndStoreMedia(mediaUrl, accessToken, messageId) {
  try {
    if (!mediaUrl) {
      logger.warn(`No media URL provided for message ${messageId}`);
      return null;
    }

    logger.info(`Downloading media from: ${mediaUrl}`);
    
    const response = await axios.get(mediaUrl, {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
      responseType: 'arraybuffer',
      timeout: 30000, // 30 seconds timeout
    });

    // Get content type from response headers
    const contentType = response.headers['content-type'];
    const contentLength = response.headers['content-length'];
    
    logger.info(`Media downloaded successfully. Type: ${contentType}, Size: ${contentLength} bytes`);
    
    // For now, return the original URL since we don't have permanent storage setup
    // In a production environment, you would:
    // 1. Save the file to cloud storage (AWS S3, Google Cloud Storage, etc.)
    // 2. Return the permanent URL
    // 3. Optionally store the file locally
    
    return {
      url: mediaUrl, // Temporary URL from WhatsApp
      mimeType: contentType,
      size: contentLength ? parseInt(contentLength) : null,
      downloadedAt: new Date(),
    };
    
  } catch (error) {
    logger.error(`Failed to download media for message ${messageId}: ${error.message}`);
    
    if (error.response) {
      logger.error(`Media download error response: ${error.response.status} ${JSON.stringify(error.response.data)}`);
    }
    
    return null;
  }
}

/**
 * Check if media URL is still valid
 */
export async function validateMediaUrl(mediaUrl, accessToken) {
  try {
    const response = await axios.head(mediaUrl, {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
      timeout: 10000,
    });
    
    return response.status === 200;
  } catch (error) {
    logger.warn(`Media URL validation failed: ${error.message}`);
    return false;
  }
}

export default {
  downloadAndStoreMedia,
  validateMediaUrl,
};
