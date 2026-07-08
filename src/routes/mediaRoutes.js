import express from 'express';
import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Message from '../models/Message.js';
import Client from '../models/Client.js';
import { protect } from '../middleware/auth.js';
import logger from '../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

// Media storage directory
const MEDIA_DIR = path.join(process.cwd(), 'public', 'media');

// Ensure media directory exists
if (!fs.existsSync(MEDIA_DIR)) {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  logger.info(`Created media directory: ${MEDIA_DIR}`);
}

/**
 * Download and save media file locally
 */
async function downloadAndSaveMedia(mediaUrl, accessToken, filename) {
  try {
    const response = await axios.get(mediaUrl, {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
      responseType: 'arraybuffer',
      timeout: 60000,
    });

    const filePath = path.join(MEDIA_DIR, filename);
    fs.writeFileSync(filePath, response.data);

    logger.info(`Media saved locally: ${filePath} (${response.data.length} bytes)`);

    return {
      success: true,
      filePath,
      size: response.data.length,
      mimeType: response.headers['content-type'],
    };
  } catch (error) {
    logger.error(`Failed to download/save media: ${error.message}`);
    return { success: false, error: error.message };
  }
}

/**
 * Generate local media URL
 */
function getLocalMediaUrl(filename) {
  const baseUrl = process.env.BASE_URL || `http://localhost:${process.env.PORT || 5000}`;
  return `${baseUrl}/media/${filename}`;
}

/**
 * Generate unique filename for media
 */
function generateMediaFilename(messageId, originalMimeType) {
  const timestamp = Date.now();
  const extension = getExtensionFromMimeType(originalMimeType);
  return `${messageId}_${timestamp}.${extension}`;
}

/**
 * Get file extension from MIME type
 */
function getExtensionFromMimeType(mimeType) {
  const mimeToExt = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'video/3gpp': '3gp',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/ogg': 'ogg',
    'application/pdf': 'pdf',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'text/plain': 'txt',
  };
  return mimeToExt[mimeType] || 'bin';
}

// @desc    Proxy media from WhatsApp to frontend
// @route   GET /api/v1/media/:messageId
// @access  Private
router.get('/:messageId', protect, async (req, res) => {
  try {
    const { messageId } = req.params;

    // Find the message
    const message = await Message.findById(messageId);
    if (!message) {
      return res.status(404).json({
        success: false,
        message: 'Message not found',
      });
    }

    // Check if message has media
    if (!message.media || !message.media.url) {
      return res.status(404).json({
        success: false,
        message: 'No media found for this message',
      });
    }

    // Get client for WhatsApp credentials
    const client = await Client.findById(message.clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this media',
      });
    }

    // Check if media is already saved locally
    const localUrl = message.metadata?.localMediaUrl;
    if (localUrl) {
      const filename = path.basename(localUrl);
      const localFilePath = path.join(MEDIA_DIR, filename);
      
      if (fs.existsSync(localFilePath)) {
        logger.info(`Serving locally stored media: ${localFilePath}`);
        
        const stat = fs.statSync(localFilePath);
        res.setHeader('Content-Type', message.media.mimeType || 'application/octet-stream');
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        
        return fs.createReadStream(localFilePath).pipe(res);
      }
    }

    // Download and save media locally
    logger.info(`Downloading media from WhatsApp for message ${messageId}`);
    
    const whatsappCreds = client.getDecryptedWhatsAppCredentials();
    const filename = generateMediaFilename(messageId, message.media.mimeType);
    
    const downloadResult = await downloadAndSaveMedia(
      message.media.url,
      whatsappCreds.accessToken,
      filename
    );

    if (!downloadResult.success) {
      // Fallback: stream directly from WhatsApp
      logger.warn(`Failed to save locally, streaming from WhatsApp: ${message.media.url}`);
      
      const response = await axios.get(message.media.url, {
        headers: {
          'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        },
        responseType: 'stream',
        timeout: 30000,
      });

      res.setHeader('Content-Type', response.headers['content-type'] || message.media.mimeType || 'application/octet-stream');
      res.setHeader('Content-Length', response.headers['content-length'] || message.media.size || '');
      res.setHeader('Cache-Control', 'public, max-age=3600');

      return response.data.pipe(res);
    }

    // Update message with local media URL
    const localMediaUrl = getLocalMediaUrl(filename);
    
    await Message.findByIdAndUpdate(messageId, {
      $set: {
        'metadata.localMediaUrl': localMediaUrl,
        'metadata.localMediaPath': downloadResult.filePath,
        'metadata.localMediaSavedAt': new Date(),
      },
    });

    logger.info(`Media saved locally and message updated. Local URL: ${localMediaUrl}`);

    // Serve the local file
    res.setHeader('Content-Type', message.media.mimeType || downloadResult.mimeType || 'application/octet-stream');
    res.setHeader('Content-Length', downloadResult.size);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    
    fs.createReadStream(downloadResult.filePath).pipe(res);

  } catch (error) {
    logger.error(`Media proxy error: ${error.message}`);
    
    if (error.response) {
      return res.status(error.response.status).json({
        success: false,
        message: 'Failed to fetch media from WhatsApp',
        error: error.response.data,
      });
    }

    res.status(500).json({
      success: false,
      message: 'Failed to proxy media',
    });
  }
});

// @desc    Get media info (without downloading)
// @route   GET /api/v1/media/:messageId/info
// @access  Private
router.get('/:messageId/info', protect, async (req, res) => {
  try {
    const { messageId } = req.params;

    const message = await Message.findById(messageId);
    if (!message) {
      return res.status(404).json({
        success: false,
        message: 'Message not found',
      });
    }

    // Get client for authorization check
    const client = await Client.findById(message.clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized',
      });
    }

    res.status(200).json({
      success: true,
      data: {
        hasMedia: !!message.media,
        whatsappUrl: message.media?.url || null,
        localUrl: message.metadata?.localMediaUrl || null,
        mimeType: message.media?.mimeType || null,
        size: message.media?.size || null,
        savedLocally: !!message.metadata?.localMediaUrl,
        savedAt: message.metadata?.localMediaSavedAt || null,
      },
    });

  } catch (error) {
    logger.error(`Media info error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Failed to get media info',
    });
  }
});

// @desc    Get or create local media URL (triggers download if not saved)
// @route   GET /api/v1/media/:messageId/local
// @access  Private
router.get('/:messageId/local', protect, async (req, res) => {
  try {
    const { messageId } = req.params;

    // Find the message
    const message = await Message.findById(messageId);
    if (!message) {
      return res.status(404).json({
        success: false,
        message: 'Message not found',
      });
    }

    // Check if message has media
    if (!message.media || !message.media.url) {
      return res.status(404).json({
        success: false,
        message: 'No media found for this message',
      });
    }

    // Get client for WhatsApp credentials and authorization
    const client = await Client.findById(message.clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this media',
      });
    }

    // Check if media is already saved locally
    const localUrl = message.metadata?.localMediaUrl;
    if (localUrl) {
      const filename = path.basename(localUrl);
      const localFilePath = path.join(MEDIA_DIR, filename);
      
      if (fs.existsSync(localFilePath)) {
        logger.info(`Local media already exists: ${localUrl}`);
        return res.status(200).json({
          success: true,
          data: {
            localUrl: localUrl,
            proxyUrl: `/api/v1/media/${messageId}`,
            directUrl: localUrl,
            mimeType: message.media.mimeType,
            size: message.media.size,
            savedAt: message.metadata?.localMediaSavedAt,
          },
        });
      }
    }

    // Download and save media locally
    logger.info(`Downloading media for local URL generation: ${messageId}`);
    
    const whatsappCreds = client.getDecryptedWhatsAppCredentials();
    const filename = generateMediaFilename(messageId, message.media.mimeType);
    
    const downloadResult = await downloadAndSaveMedia(
      message.media.url,
      whatsappCreds.accessToken,
      filename
    );

    if (!downloadResult.success) {
      return res.status(500).json({
        success: false,
        message: 'Failed to download media',
        error: downloadResult.error,
      });
    }

    // Update message with local media URL
    const localMediaUrl = getLocalMediaUrl(filename);
    
    await Message.findByIdAndUpdate(messageId, {
      $set: {
        'metadata.localMediaUrl': localMediaUrl,
        'metadata.localMediaPath': downloadResult.filePath,
        'metadata.localMediaSavedAt': new Date(),
      },
    });

    logger.info(`Media downloaded and local URL generated: ${localMediaUrl}`);

    res.status(200).json({
      success: true,
      data: {
        localUrl: localMediaUrl,
        proxyUrl: `/api/v1/media/${messageId}`,
        directUrl: localMediaUrl,
        mimeType: message.media.mimeType || downloadResult.mimeType,
        size: downloadResult.size,
        savedAt: new Date(),
      },
    });

  } catch (error) {
    logger.error(`Get local media URL error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Failed to get local media URL',
    });
  }
});

export default router;
