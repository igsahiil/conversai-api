import express from 'express';
import {
  getDecryptedWhatsAppCredentials,
  getDecryptedContact,
  getDecryptedContacts,
  maskSensitiveData,
  generateEncryptionKey,
} from '../controllers/encryptionController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();

// Protect all routes
router.use(protectOrApiKey);

// Get decrypted WhatsApp credentials (Owner/Admin only)
router.get('/whatsapp-credentials/:clientId', validate, getDecryptedWhatsAppCredentials);

// Get decrypted contact
router.get('/contact/:contactId', validate, getDecryptedContact);

// Get decrypted contacts list
router.get('/contacts', validate, getDecryptedContacts);

// Mask sensitive data
router.post('/mask', validate, maskSensitiveData);

// Generate encryption key (Super Admin only)
router.post('/generate-key', validate, generateEncryptionKey);

export default router;
