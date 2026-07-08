import express from 'express';
import {
  createApiKey,
  getApiKeys,
  getApiKeyById,
  updateApiKey,
  revokeApiKey,
  deleteApiKey,
  regenerateApiKey,
} from '../controllers/apiKeyController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { body, param } from 'express-validator';
import { validate } from '../middleware/validator.js';

const router = express.Router();

const createApiKeyValidator = [
  body('name')
    .notEmpty()
    .withMessage('API key name is required')
    .trim()
    .isLength({ min: 3, max: 50 })
    .withMessage('Name must be between 3 and 50 characters'),
  body('permissions')
    .optional()
    .isArray()
    .withMessage('Permissions must be an array')
    .custom((value) => {
      const validPermissions = ['read', 'write', 'delete', 'admin'];
      return value.every((perm) => validPermissions.includes(perm));
    })
    .withMessage('Invalid permission value'),
  body('expiresAt')
    .optional()
    .isISO8601()
    .withMessage('Expiration date must be a valid ISO 8601 date'),
  body('ipWhitelist')
    .optional()
    .isArray()
    .withMessage('IP whitelist must be an array'),
  body('rateLimit.requestsPerMinute')
    .optional()
    .isInt({ min: 1, max: 1000 })
    .withMessage('Requests per minute must be between 1 and 1000'),
  body('rateLimit.requestsPerHour')
    .optional()
    .isInt({ min: 1, max: 100000 })
    .withMessage('Requests per hour must be between 1 and 100000'),
];

const updateApiKeyValidator = [
  param('keyId').isMongoId().withMessage('Invalid API key ID'),
  body('name')
    .optional()
    .trim()
    .isLength({ min: 3, max: 50 })
    .withMessage('Name must be between 3 and 50 characters'),
  body('permissions')
    .optional()
    .isArray()
    .withMessage('Permissions must be an array')
    .custom((value) => {
      const validPermissions = ['read', 'write', 'delete', 'admin'];
      return value.every((perm) => validPermissions.includes(perm));
    })
    .withMessage('Invalid permission value'),
  body('expiresAt')
    .optional()
    .isISO8601()
    .withMessage('Expiration date must be a valid ISO 8601 date'),
  body('ipWhitelist')
    .optional()
    .isArray()
    .withMessage('IP whitelist must be an array'),
];

const keyIdValidator = [
  param('keyId').isMongoId().withMessage('Invalid API key ID'),
];

router.post('/', protectOrApiKey, createApiKeyValidator, validate, createApiKey);
router.get('/', protectOrApiKey, getApiKeys);
router.get('/:keyId', protectOrApiKey, keyIdValidator, validate, getApiKeyById);
router.put('/:keyId', protectOrApiKey, updateApiKeyValidator, validate, updateApiKey);
router.patch('/:keyId/revoke', protectOrApiKey, keyIdValidator, validate, revokeApiKey);
router.delete('/:keyId', protectOrApiKey, keyIdValidator, validate, deleteApiKey);
router.post('/:keyId/regenerate', protectOrApiKey, keyIdValidator, validate, regenerateApiKey);

export default router;
