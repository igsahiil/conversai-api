import CryptoJS from 'crypto-js';
import crypto from 'crypto';
import logger from './logger.js';
import dotenv from 'dotenv';

dotenv.config();
const config = {
  encryptionKey: process.env.ENCRYPTION_KEY,
  signingKey: process.env.SIGNING_KEY,
};
/**
 * Encryption Utility Service
 * Provides AES-256 encryption/decryption for sensitive data
 */

class EncryptionService {
  constructor() {
    this.encryptionKey = config.encryptionKey;
    this.signingKey = config.signingKey;
    
    if (!this.encryptionKey) {
      logger.error('ENCRYPTION_KEY not found in environment variables');
      throw new Error('Encryption key not configured');
    }
  }

  /**
   * Encrypt data using AES-256
   * @param {string} data - Data to encrypt
   * @returns {string} - Encrypted data
   */
  encrypt(data) {
    if (!data) return null;
    
    try {
      const encrypted = CryptoJS.AES.encrypt(data, this.encryptionKey).toString();
      return encrypted;
    } catch (error) {
      logger.error(`Encryption error: ${error.message}`);
      throw new Error('Failed to encrypt data');
    }
  }

  /**
   * Decrypt data using AES-256
   * @param {string} encryptedData - Encrypted data
   * @returns {string} - Decrypted data
   */
  decrypt(encryptedData) {
    if (!encryptedData) return null;
    
    try {
      const decrypted = CryptoJS.AES.decrypt(encryptedData, this.encryptionKey).toString(CryptoJS.enc.Utf8);
      return decrypted;
    } catch (error) {
      logger.error(`Decryption error: ${error.message}`);
      throw new Error('Failed to decrypt data');
    }
  }

  /**
   * Encrypt multiple fields in an object
   * @param {object} obj - Object with fields to encrypt
   * @param {array} fields - Array of field names to encrypt
   * @returns {object} - Object with encrypted fields
   */
  encryptFields(obj, fields) {
    const encrypted = { ...obj };
    
    fields.forEach(field => {
      if (obj[field]) {
        encrypted[field] = this.encrypt(obj[field]);
      }
    });
    
    return encrypted;
  }

  /**
   * Decrypt multiple fields in an object
   * @param {object} obj - Object with encrypted fields
   * @param {array} fields - Array of field names to decrypt
   * @returns {object} - Object with decrypted fields
   */
  decryptFields(obj, fields) {
    const decrypted = { ...obj };
    
    fields.forEach(field => {
      if (obj[field]) {
        decrypted[field] = this.decrypt(obj[field]);
      }
    });
    
    return decrypted;
  }

  /**
   * Hash data using SHA-256 (one-way)
   * @param {string} data - Data to hash
   * @returns {string} - Hashed data
   */
  hash(data) {
    if (!data) return null;
    
    try {
      return crypto.createHash('sha256').update(data).digest('hex');
    } catch (error) {
      logger.error(`Hashing error: ${error.message}`);
      throw new Error('Failed to hash data');
    }
  }

  /**
   * Generate a random token
   * @param {number} bytes - Number of random bytes (default: 32)
   * @returns {string} - Random token
   */
  generateToken(bytes = 32) {
    return crypto.randomBytes(bytes).toString('hex');
  }

  /**
   * Encrypt nested object fields (supports dot notation)
   * @param {object} obj - Object to encrypt
   * @param {array} fieldPaths - Array of field paths (e.g., ['user.email', 'config.token'])
   * @returns {object} - Object with encrypted nested fields
   */
  encryptNestedFields(obj, fieldPaths) {
    const result = JSON.parse(JSON.stringify(obj)); // Deep clone
    
    fieldPaths.forEach(path => {
      const keys = path.split('.');
      let current = result;
      
      // Navigate to the parent object
      for (let i = 0; i < keys.length - 1; i++) {
        if (!current[keys[i]]) return;
        current = current[keys[i]];
      }
      
      // Encrypt the final field
      const finalKey = keys[keys.length - 1];
      if (current[finalKey]) {
        current[finalKey] = this.encrypt(current[finalKey]);
      }
    });
    
    return result;
  }

  /**
   * Decrypt nested object fields (supports dot notation)
   * @param {object} obj - Object with encrypted fields
   * @param {array} fieldPaths - Array of field paths to decrypt
   * @returns {object} - Object with decrypted nested fields
   */
  decryptNestedFields(obj, fieldPaths) {
    const result = JSON.parse(JSON.stringify(obj)); // Deep clone
    
    fieldPaths.forEach(path => {
      const keys = path.split('.');
      let current = result;
      
      // Navigate to the parent object
      for (let i = 0; i < keys.length - 1; i++) {
        if (!current[keys[i]]) return;
        current = current[keys[i]];
      }
      
      // Decrypt the final field
      const finalKey = keys[keys.length - 1];
      if (current[finalKey]) {
        current[finalKey] = this.decrypt(current[finalKey]);
      }
    });
    
    return result;
  }

  /**
   * Mask sensitive data for display (show only last 4 characters)
   * @param {string} data - Data to mask
   * @param {number} visibleChars - Number of characters to show (default: 4)
   * @returns {string} - Masked data
   */
  mask(data, visibleChars = 4) {
    if (!data || data.length <= visibleChars) return data;
    
    const masked = '*'.repeat(data.length - visibleChars) + data.slice(-visibleChars);
    return masked;
  }

  /**
   * Verify if data matches encrypted value
   * @param {string} plainData - Plain text data
   * @param {string} encryptedData - Encrypted data to compare
   * @returns {boolean} - True if match
   */
  verify(plainData, encryptedData) {
    try {
      const decrypted = this.decrypt(encryptedData);
      return plainData === decrypted;
    } catch (error) {
      return false;
    }
  }
}

// Export singleton instance
const encryptionService = new EncryptionService();

export default encryptionService;

// Named exports for convenience
export const encrypt = (data) => encryptionService.encrypt(data);
export const decrypt = (data) => encryptionService.decrypt(data);
export const hash = (data) => encryptionService.hash(data);
export const encryptFields = (obj, fields) => encryptionService.encryptFields(obj, fields);
export const decryptFields = (obj, fields) => encryptionService.decryptFields(obj, fields);
export const encryptNestedFields = (obj, paths) => encryptionService.encryptNestedFields(obj, paths);
export const decryptNestedFields = (obj, paths) => encryptionService.decryptNestedFields(obj, paths);
export const mask = (data, visibleChars) => encryptionService.mask(data, visibleChars);
export const generateToken = (bytes) => encryptionService.generateToken(bytes);
