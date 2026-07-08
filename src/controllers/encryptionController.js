import Client from '../models/Client.js';
import Contact from '../models/Contact.js';
import logger from '../utils/logger.js';
import encryptionService from '../utils/encryption.js';

/**
 * Encryption Controller
 * Provides secure access to decrypted data for authorized users
 */

// @desc    Get decrypted WhatsApp credentials
// @route   GET /api/v1/encryption/whatsapp-credentials/:clientId
// @access  Private (Owner/Admin only)
export const getDecryptedWhatsAppCredentials = async (req, res, next) => {
  try {
    const { clientId } = req.params;

    // Get client
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization - only owner or super-admin
    if (req.user.role !== 'super-admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access WhatsApp credentials',
      });
    }

    // Get decrypted credentials
    const credentials = client.getDecryptedWhatsAppCredentials();

    if (!credentials) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp not connected',
      });
    }

    logger.info(`WhatsApp credentials accessed by user ${req.user._id} for client ${clientId}`);

    res.status(200).json({
      success: true,
      data: credentials,
    });
  } catch (error) {
    logger.error(`Get decrypted WhatsApp credentials error: ${error.message}`);
    next(error);
  }
};

// @desc    Get decrypted contact data
// @route   GET /api/v1/encryption/contact/:contactId
// @access  Private
export const getDecryptedContact = async (req, res, next) => {
  try {
    const { contactId } = req.params;

    // Get contact
    const contact = await Contact.findById(contactId);
    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    // Check authorization - user must have access to the client
    const client = await Client.findById(contact.clientId);
    const isOwner = client.userId.toString() === req.user._id.toString();
    const isTeamMember = client.teamMembers.some(
      memberId => memberId.toString() === req.user._id.toString()
    );

    if (req.user.role !== 'super-admin' && !isOwner && !isTeamMember) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this contact',
      });
    }

    // Get decrypted contact data
    const decryptedContact = contact.getDecryptedData();

    logger.info(`Contact data accessed by user ${req.user._id} for contact ${contactId}`);

    res.status(200).json({
      success: true,
      data: decryptedContact,
    });
  } catch (error) {
    logger.error(`Get decrypted contact error: ${error.message}`);
    next(error);
  }
};

// @desc    Get decrypted contacts list
// @route   GET /api/v1/encryption/contacts?clientId=xxx
// @access  Private
export const getDecryptedContacts = async (req, res, next) => {
  try {
    const { clientId } = req.query;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    // Check authorization
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    const isOwner = client.userId.toString() === req.user._id.toString();
    const isTeamMember = client.teamMembers.some(
      memberId => memberId.toString() === req.user._id.toString()
    );

    if (req.user.role !== 'super-admin' && !isOwner && !isTeamMember) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this client',
      });
    }

    // Get contacts
    const contacts = await Contact.find({ clientId })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Contact.countDocuments({ clientId });

    // Decrypt all contacts
    const decryptedContacts = contacts.map(contact => contact.getDecryptedData());

    logger.info(`Contacts list accessed by user ${req.user._id} for client ${clientId}`);

    res.status(200).json({
      success: true,
      count: decryptedContacts.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: decryptedContacts,
    });
  } catch (error) {
    logger.error(`Get decrypted contacts error: ${error.message}`);
    next(error);
  }
};

// @desc    Mask sensitive data (for display purposes)
// @route   POST /api/v1/encryption/mask
// @access  Private
export const maskSensitiveData = async (req, res, next) => {
  try {
    const { data, visibleChars = 4 } = req.body;

    if (!data) {
      return res.status(400).json({
        success: false,
        message: 'Data is required',
      });
    }

    const masked = encryptionService.mask(data, visibleChars);

    res.status(200).json({
      success: true,
      data: {
        original: data,
        masked,
      },
    });
  } catch (error) {
    logger.error(`Mask data error: ${error.message}`);
    next(error);
  }
};

// @desc    Generate encryption key (Super Admin only)
// @route   POST /api/v1/encryption/generate-key
// @access  Private (Super Admin only)
export const generateEncryptionKey = async (req, res, next) => {
  try {
    // Only super-admin can generate keys
    if (req.user.role !== 'super-admin') {
      return res.status(403).json({
        success: false,
        message: 'Not authorized - Super Admin only',
      });
    }

    const { bytes = 32 } = req.body;

    const key = encryptionService.generateToken(bytes);

    logger.warn(`Encryption key generated by super-admin ${req.user._id}`);

    res.status(200).json({
      success: true,
      data: {
        key,
        bytes,
        note: 'Store this key securely in your .env file as ENCRYPTION_KEY',
      },
    });
  } catch (error) {
    logger.error(`Generate key error: ${error.message}`);
    next(error);
  }
};

export default {
  getDecryptedWhatsAppCredentials,
  getDecryptedContact,
  getDecryptedContacts,
  maskSensitiveData,
  generateEncryptionKey,
};
