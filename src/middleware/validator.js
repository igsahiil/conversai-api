import { body, param, query, validationResult } from 'express-validator';

// Validation middleware to check for errors
export const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: errors.array().map((err) => ({
        field: err.path,
        message: err.msg,
      })),
    });
  }
  next();
};

// Auth validators
export const registerValidator = [
  body('name').trim().notEmpty().withMessage('Name is required'),
  body('email').optional().isEmail().withMessage('Please provide a valid email'),
  body('phoneNumber').trim().notEmpty().withMessage('Phone number is required'),
  body('planId').notEmpty().withMessage('Plan ID is required').isMongoId().withMessage('Invalid plan ID'),
  body('billingCycle')
    .notEmpty()
    .withMessage('Billing cycle is required')
    .isIn(['monthly', 'yearly'])
    .withMessage('Billing cycle must be monthly or yearly'),
  body('razorpay_order_id').optional().trim().notEmpty().withMessage('Razorpay order ID cannot be empty'),
  body('razorpay_payment_id').optional().trim().notEmpty().withMessage('Razorpay payment ID cannot be empty'),
  body('razorpay_signature').optional().trim().notEmpty().withMessage('Razorpay signature cannot be empty'),
  body('password')
    .isLength({ min: 6 })
    .withMessage('Password must be at least 6 characters'),
];

export const loginValidator = [
  body('phoneNumber').trim().notEmpty().withMessage('Phone number is required'),
  body('password').notEmpty().withMessage('Password is required'),
];

// Client validators
export const createClientValidator = [
  body('name').trim().notEmpty().withMessage('Client name is required'),
  body('email').optional().isEmail().withMessage('Please provide a valid email'),
  body('phone').trim().notEmpty().withMessage('Phone number is required'),
  body('plan')
    .optional()
    .isIn(['Free', 'Starter', 'Growth', 'Pro', 'Business', 'Enterprise'])
    .withMessage('Invalid plan'),
];

export const updateClientValidator = [
  body('name').optional().trim().notEmpty().withMessage('Name cannot be empty'),
  body('email').optional().isEmail().withMessage('Please provide a valid email'),
  body('phone').optional().trim().notEmpty().withMessage('Phone cannot be empty'),
  body('status')
    .optional()
    .isIn(['active', 'pending', 'suspended'])
    .withMessage('Invalid status'),
];

// WhatsApp Number validators
export const createNumberValidator = [
  body('phoneNumber').trim().notEmpty().withMessage('Phone number is required'),
  body('name').trim().notEmpty().withMessage('Name is required'),
  body('region').trim().notEmpty().withMessage('Region is required'),
  body('clientId').notEmpty().withMessage('Client ID is required'),
];

export const createWhatsAppNumberValidator = [
  body('phoneNumber').trim().notEmpty().withMessage('Phone number is required'),
  body('name').trim().notEmpty().withMessage('Name is required'),
  body('phoneNumberId').optional().trim(),
  body('region').optional().trim(),
];

export const updateWhatsAppNumberValidator = [
  body('name').optional().trim().notEmpty().withMessage('Name cannot be empty'),
  body('status')
    .optional()
    .isIn(['active', 'pending', 'disconnected', 'suspended'])
    .withMessage('Invalid status'),
  body('settings').optional().isObject().withMessage('Settings must be an object'),
];

// Message validators
export const sendMessageValidator = [
  body('to').trim().notEmpty().withMessage('Recipient number is required'),
  body('content').trim().notEmpty().withMessage('Message content is required'),
  body('numberId').notEmpty().withMessage('Number ID is required'),
  body('type')
    .optional()
    .isIn(['text', 'image', 'video', 'document', 'audio', 'template'])
    .withMessage('Invalid message type'),
];

// Template validators
export const createTemplateValidator = [
  body('name').trim().notEmpty().withMessage('Template name is required'),
  body('category')
    .isIn(['MARKETING', 'UTILITY', 'AUTHENTICATION'])
    .withMessage('Invalid category'),
  body('language').trim().notEmpty().withMessage('Language is required'),
  body('content.body').trim().notEmpty().withMessage('Template body is required'),
];

// Webhook validators
export const createWebhookValidator = [
  body('url')
    .trim()
    .notEmpty()
    .withMessage('Webhook URL is required')
    .isURL()
    .withMessage('Please provide a valid URL'),
  body('events')
    .isArray({ min: 1 })
    .withMessage('At least one event is required'),
  body('clientId').notEmpty().withMessage('Client ID is required'),
];

// Integration validators
export const createTelegramIntegrationValidator = [
  body('botToken').trim().notEmpty().withMessage('Bot token is required'),
  body('webhookUrl')
    .optional()
    .isURL()
    .withMessage('Please provide a valid webhook URL'),
];

export const createEmailIntegrationValidator = [
  body('email').isEmail().withMessage('Please provide a valid email'),
  body('clientId').trim().notEmpty().withMessage('Client ID is required'),
  body('clientSecret').trim().notEmpty().withMessage('Client secret is required'),
];

// Pagination validators
export const paginationValidator = [
  query('page')
    .optional()
    .isInt({ min: 1 })
    .withMessage('Page must be a positive integer'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 100 })
    .withMessage('Limit must be between 1 and 100'),
];

// ID param validator
export const idParamValidator = [
  param('id').isMongoId().withMessage('Invalid ID format'),
];

// Subscription validators
export const createPlanValidator = [
  body('name')
    .trim()
    .notEmpty()
    .withMessage('Plan name is required')
    .isIn(['Free', 'Starter', 'Growth', 'Pro', 'Business', 'Enterprise'])
    .withMessage('Invalid plan name'),
  body('displayName').trim().notEmpty().withMessage('Display name is required'),
  body('description').trim().notEmpty().withMessage('Description is required'),
  body('price.monthly').isNumeric().withMessage('Monthly price must be a number'),
  body('price.yearly').isNumeric().withMessage('Yearly price must be a number'),
  body('features.messagesPerMonth').isInt({ min: -1 }).withMessage('Messages per month must be a valid number'),
  body('features.whatsappNumbers').isInt({ min: 1 }).withMessage('WhatsApp numbers must be at least 1'),
  body('features.businesses').optional().isInt({ min: 1 }).withMessage('Businesses must be at least 1'),
  body('features.teamMembers').isInt({ min: 1 }).withMessage('Team members must be at least 1'),
];

export const updatePlanValidator = [
  body('displayName').optional().trim().notEmpty().withMessage('Display name cannot be empty'),
  body('description').optional().trim().notEmpty().withMessage('Description cannot be empty'),
  body('price.monthly').optional().isNumeric().withMessage('Monthly price must be a number'),
  body('price.yearly').optional().isNumeric().withMessage('Yearly price must be a number'),
  body('isActive').optional().isBoolean().withMessage('isActive must be a boolean'),
];

export const createSubscriptionValidator = [
  body('planId').notEmpty().withMessage('Plan ID is required').isMongoId().withMessage('Invalid plan ID'),
  body('billingCycle')
    .notEmpty()
    .withMessage('Billing cycle is required')
    .isIn(['monthly', 'yearly'])
    .withMessage('Billing cycle must be monthly or yearly'),
];

export const createRazorpayOrderValidator = [
  body('planId').notEmpty().withMessage('Plan ID is required').isMongoId().withMessage('Invalid plan ID'),
  body('billingCycle')
    .notEmpty()
    .withMessage('Billing cycle is required')
    .isIn(['monthly', 'yearly'])
    .withMessage('Billing cycle must be monthly or yearly'),
  body('name').optional().trim().notEmpty().withMessage('Name cannot be empty'),
  body('phoneNumber').optional().trim().notEmpty().withMessage('Phone number cannot be empty'),
];

export const changePlanValidator = [
  body('newPlanId').notEmpty().withMessage('New plan ID is required').isMongoId().withMessage('Invalid plan ID'),
];

export const addPaymentValidator = [
  body('amount').isNumeric().withMessage('Amount is required and must be a number'),
  body('transactionId').trim().notEmpty().withMessage('Transaction ID is required'),
  body('paymentMethod')
    .optional()
    .isIn(['card', 'bank_transfer', 'paypal', 'stripe', 'razorpay', 'manual'])
    .withMessage('Invalid payment method'),
];

export default {
  validate,
  registerValidator,
  loginValidator,
  createClientValidator,
  updateClientValidator,
  createNumberValidator,
  createWhatsAppNumberValidator,
  updateWhatsAppNumberValidator,
  sendMessageValidator,
  createTemplateValidator,
  createWebhookValidator,
  createTelegramIntegrationValidator,
  createEmailIntegrationValidator,
  paginationValidator,
  idParamValidator,
  createPlanValidator,
  updatePlanValidator,
  createSubscriptionValidator,
  createRazorpayOrderValidator,
  changePlanValidator,
  addPaymentValidator,
};
