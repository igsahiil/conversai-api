import mongoose from 'mongoose';
import crypto from 'crypto';

const settingsSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: false,
    },
    category: {
      type: String,
      enum: [
        'system',
        'server',
        'database',
        'jwt',
        'whatsapp',
        'telegram',
        'microsoft',
        'email',
        'redis',
        'webhook',
        'rate_limit',
        'file_upload',
        'logging',
        'session',
        'pagination',
        'api_keys',
        'odoo',
        'payment',
        'billing',
        'system_admin',
        'security',
        'ai',
      ],
      required: true,
    },
    key: {
      type: String,
      required: true,
    },
    value: {
      type: String,
      required: true,
    },
    isEncrypted: {
      type: Boolean,
      default: false,
    },
    isSensitive: {
      type: Boolean,
      default: false,
    },
    description: {
      type: String,
    },
    dataType: {
      type: String,
      enum: ['string', 'number', 'boolean', 'url', 'email', 'json'],
      default: 'string',
    },
    isEditable: {
      type: Boolean,
      default: true,
    },
    isRequired: {
      type: Boolean,
      default: false,
    },
    defaultValue: {
      type: String,
    },
    validationRules: {
      min: Number,
      max: Number,
      pattern: String,
      enum: [String],
    },
  },
  {
    timestamps: true,
  }
);

// Compound index for unique key per user and category
settingsSchema.index({ userId: 1, category: 1, key: 1 }, { unique: true });

// Encryption key from environment
const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'default-32-char-encryption-key';
const ALGORITHM = 'aes-256-cbc';

// Encrypt sensitive data before saving
settingsSchema.pre('save', function () {
  if (this.isModified('value') && this.isSensitive && !this.isEncrypted) {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(
      ALGORITHM,
      Buffer.from(ENCRYPTION_KEY.padEnd(32, '0').slice(0, 32)),
      iv
    );
    let encrypted = cipher.update(this.value, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    this.value = iv.toString('hex') + ':' + encrypted;
    this.isEncrypted = true;
  }
});

// Method to decrypt sensitive data
settingsSchema.methods.getDecryptedValue = function () {
  if (!this.isEncrypted || !this.isSensitive) {
    return this.value;
  }

  try {
    const parts = this.value.split(':');
    const iv = Buffer.from(parts[0], 'hex');
    const encryptedText = parts[1];
    const decipher = crypto.createDecipheriv(
      ALGORITHM,
      Buffer.from(ENCRYPTION_KEY.padEnd(32, '0').slice(0, 32)),
      iv
    );
    let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (error) {
    throw new Error('Failed to decrypt value');
  }
};

// Method to get value with proper type casting
settingsSchema.methods.getTypedValue = function () {
  const value = this.getDecryptedValue();

  switch (this.dataType) {
    case 'number':
      return Number(value);
    case 'boolean':
      return value === 'true' || value === '1';
    case 'json':
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    default:
      return value;
  }
};

// Static method to get setting by key
settingsSchema.statics.getSetting = async function (userId, category, key, defaultValue = null) {
  const setting = await this.findOne({ userId, category, key });
  if (!setting) {
    return defaultValue;
  }
  return setting.getTypedValue();
};

// Static method to set setting
settingsSchema.statics.setSetting = async function (userId, category, key, value, options = {}) {
  const setting = await this.findOneAndUpdate(
    { userId, category, key },
    {
      value: String(value),
      ...options,
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return setting;
};

// Static method to get all settings for a category
settingsSchema.statics.getCategorySettings = async function (userId, category) {
  const settings = await this.find({ userId, category });
  const result = {};
  settings.forEach((setting) => {
    result[setting.key] = setting.getTypedValue();
  });
  return result;
};

// Static method to get all settings as object
settingsSchema.statics.getAllSettings = async function (userId) {
  const settings = await this.find({ userId });
  const result = {};
  settings.forEach((setting) => {
    if (!result[setting.category]) {
      result[setting.category] = {};
    }
    result[setting.category][setting.key] = setting.getTypedValue();
  });
  return result;
};

// Static method to initialize default settings from env
settingsSchema.statics.initializeFromEnv = async function (userId) {
  const defaultSettings = [
    // // Server Configuration
    // { category: 'server', key: 'PORT', value: process.env.PORT || '8000', dataType: 'number', description: 'Server port' },
    // { category: 'server', key: 'NODE_ENV', value: process.env.NODE_ENV || 'development', description: 'Environment' },
    // { category: 'server', key: 'API_VERSION', value: process.env.API_VERSION || 'v1', description: 'API version' },
    // { category: 'server', key: 'FRONTEND_URL', value: process.env.FRONTEND_URL || '', dataType: 'url', description: 'Frontend URL for CORS' },

    // Database
    // { category: 'database', key: 'MONGODB_URI', value: process.env.MONGODB_URI || '', isSensitive: true, description: 'MongoDB connection string' },

    // JWT
    // { category: 'jwt', key: 'JWT_SECRET', value: process.env.JWT_SECRET || '', isSensitive: true, isRequired: true, description: 'JWT secret key' },
    // { category: 'jwt', key: 'JWT_EXPIRE', value: process.env.JWT_EXPIRE || '7d', description: 'JWT expiration time' },
    // { category: 'jwt', key: 'JWT_REFRESH_SECRET', value: process.env.JWT_REFRESH_SECRET || '', isSensitive: true, description: 'JWT refresh secret' },
    // { category: 'jwt', key: 'JWT_REFRESH_EXPIRE', value: process.env.JWT_REFRESH_EXPIRE || '30d', description: 'JWT refresh expiration' },

    // WhatsApp
    { category: 'whatsapp', key: 'WHATSAPP_API_URL', value: process.env.WHATSAPP_API_URL || 'https://graph.facebook.com/v18.0', dataType: 'url', description: 'WhatsApp API URL' },
    { category: 'whatsapp', key: 'WHATSAPP_ACCESS_TOKEN', value: process.env.WHATSAPP_ACCESS_TOKEN || '', isSensitive: true, description: 'WhatsApp access token' },
    { category: 'whatsapp', key: 'WHATSAPP_PHONE_NUMBER_ID', value: process.env.WHATSAPP_PHONE_NUMBER_ID || '', description: 'WhatsApp phone number ID' },
    { category: 'whatsapp', key: 'WHATSAPP_BUSINESS_ACCOUNT_ID', value: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '', description: 'WhatsApp business account ID' },
    { category: 'whatsapp', key: 'WHATSAPP_WEBHOOK_VERIFY_TOKEN', value: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '', isSensitive: true, description: 'Webhook verify token' },

    // Telegram
    { category: 'telegram', key: 'TELEGRAM_BOT_TOKEN', value: process.env.TELEGRAM_BOT_TOKEN || '', isSensitive: true, description: 'Telegram bot token' },
    { category: 'telegram', key: 'TELEGRAM_API_URL', value: process.env.TELEGRAM_API_URL || 'https://api.telegram.org', dataType: 'url', description: 'Telegram API URL' },

    // Microsoft
    { category: 'microsoft', key: 'MICROSOFT_CLIENT_ID', value: process.env.MICROSOFT_CLIENT_ID || '', description: 'Microsoft client ID' },
    { category: 'microsoft', key: 'MICROSOFT_CLIENT_SECRET', value: process.env.MICROSOFT_CLIENT_SECRET || '', isSensitive: true, description: 'Microsoft client secret' },
    { category: 'microsoft', key: 'MICROSOFT_TENANT_ID', value: process.env.MICROSOFT_TENANT_ID || '', description: 'Microsoft tenant ID' },
    { category: 'microsoft', key: 'MICROSOFT_REDIRECT_URI', value: process.env.MICROSOFT_REDIRECT_URI || '', dataType: 'url', description: 'Microsoft redirect URI' },
    { category: 'microsoft', key: 'MICROSOFT_GRAPH_API_URL', value: process.env.MICROSOFT_GRAPH_API_URL || 'https://graph.microsoft.com/v1.0', dataType: 'url', description: 'Microsoft Graph API URL' },

    // Email
    { category: 'email', key: 'SMTP_HOST', value: process.env.SMTP_HOST || 'smtp.gmail.com', description: 'SMTP host' },
    { category: 'email', key: 'SMTP_PORT', value: process.env.SMTP_PORT || '587', dataType: 'number', description: 'SMTP port' },
    { category: 'email', key: 'SMTP_USER', value: process.env.SMTP_USER || '', dataType: 'email', description: 'SMTP username' },
    { category: 'email', key: 'SMTP_PASS', value: process.env.SMTP_PASS || '', isSensitive: true, description: 'SMTP password' },
    { category: 'email', key: 'SMTP_FROM', value: process.env.SMTP_FROM || 'noreply@conversai.io', dataType: 'email', description: 'From email address' },

    // Redis
    // { category: 'redis', key: 'REDIS_HOST', value: process.env.REDIS_HOST || 'localhost', description: 'Redis host' },
    // { category: 'redis', key: 'REDIS_PORT', value: process.env.REDIS_PORT || '6379', dataType: 'number', description: 'Redis port' },
    // { category: 'redis', key: 'REDIS_PASSWORD', value: process.env.REDIS_PASSWORD || '', isSensitive: true, description: 'Redis password' },

    // Rate Limiting
    // { category: 'rate_limit', key: 'RATE_LIMIT_WINDOW_MS', value: process.env.RATE_LIMIT_WINDOW_MS || '900000', dataType: 'number', description: 'Rate limit window (ms)' },
    // { category: 'rate_limit', key: 'RATE_LIMIT_MAX_REQUESTS', value: process.env.RATE_LIMIT_MAX_REQUESTS || '100', dataType: 'number', description: 'Max requests per window' },

    // File Upload
    // { category: 'file_upload', key: 'MAX_FILE_SIZE', value: process.env.MAX_FILE_SIZE || '10485760', dataType: 'number', description: 'Max file size (bytes)' },
    // { category: 'file_upload', key: 'UPLOAD_PATH', value: process.env.UPLOAD_PATH || './uploads', description: 'Upload directory path' },

    // Logging
    // { category: 'logging', key: 'LOG_LEVEL', value: process.env.LOG_LEVEL || 'info', description: 'Log level' },
    // { category: 'logging', key: 'LOG_FILE', value: process.env.LOG_FILE || './logs/app.log', description: 'Log file path' },

    // Webhook
    { category: 'webhook', key: 'WEBHOOK_RETRY_ATTEMPTS', value: process.env.WEBHOOK_RETRY_ATTEMPTS || '3', dataType: 'number', description: 'Webhook retry attempts' },
    { category: 'webhook', key: 'WEBHOOK_RETRY_DELAY', value: process.env.WEBHOOK_RETRY_DELAY || '5000', dataType: 'number', description: 'Webhook retry delay (ms)' },

    // API Keys
    // { category: 'api_keys', key: 'API_KEY_LENGTH', value: process.env.API_KEY_LENGTH || '32', dataType: 'number', description: 'API key length' },
    // { category: 'api_keys', key: 'API_KEY_PREFIX', value: process.env.API_KEY_PREFIX || 'wsk_', description: 'API key prefix' },

    // Session
    // { category: 'session', key: 'SESSION_SECRET', value: process.env.SESSION_SECRET || '', isSensitive: true, description: 'Session secret key' },
    // { category: 'session', key: 'SESSION_EXPIRE', value: process.env.SESSION_EXPIRE || '86400000', dataType: 'number', description: 'Session expiration (ms)' },

    // Pagination
    { category: 'pagination', key: 'DEFAULT_PAGE_SIZE', value: process.env.DEFAULT_PAGE_SIZE || '20', dataType: 'number', description: 'Default page size' },
    { category: 'pagination', key: 'MAX_PAGE_SIZE', value: process.env.MAX_PAGE_SIZE || '100', dataType: 'number', description: 'Maximum page size' },
  ];

  const operations = defaultSettings.map((setting) =>
    this.findOneAndUpdate(
      { userId, category: setting.category, key: setting.key },
      { ...setting, userId },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    )
  );

  await Promise.all(operations);
  return true;
};

const Settings = mongoose.model('Settings', settingsSchema);

export default Settings;
