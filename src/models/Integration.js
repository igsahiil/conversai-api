import mongoose from 'mongoose';
import CryptoJS from 'crypto-js';

const integrationSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ['telegram', 'email'],
      required: [true, 'Please specify integration type'],
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    config: {
      telegram: {
        botToken: String,
        webhookUrl: String,
        chatId: String,
      },
      email: {
        provider: {
          type: String,
          enum: ['microsoft365', 'gmail'],
          default: 'microsoft365',
        },
        clientId: String,
        clientSecret: String,
        email: String,
        refreshToken: String,
        accessToken: String,
        tokenExpiry: Date,
      },
    },
    status: {
      type: String,
      enum: ['connected', 'disconnected', 'error', 'pending'],
      default: 'pending',
    },
    settings: {
      autoSync: {
        type: Boolean,
        default: true,
      },
      syncInterval: {
        type: Number,
        default: 300000, // 5 minutes in milliseconds
      },
      notifications: {
        type: Boolean,
        default: true,
      },
      messageLogging: {
        type: Boolean,
        default: true,
      },
      // Telegram specific
      telegram: {
        forwardToWhatsApp: {
          type: Boolean,
          default: false,
        },
        forwardToTelegram: {
          type: Boolean,
          default: false,
        },
      },
      // Email specific
      email: {
        autoForwardEmails: {
          type: Boolean,
          default: false,
        },
        calendarReminders: {
          type: Boolean,
          default: true,
        },
        emailNotifications: {
          type: Boolean,
          default: true,
        },
        attachmentSync: {
          type: Boolean,
          default: false,
        },
      },
    },
    lastSync: {
      type: Date,
      default: null,
    },
    lastError: {
      message: String,
      timestamp: Date,
    },
    syncCount: {
      type: Number,
      default: 0,
    },
    errorCount: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
integrationSchema.index({ clientId: 1, type: 1 });
integrationSchema.index({ status: 1 });

// Encrypt sensitive data before saving
integrationSchema.pre('save', function () {
  const encryptionKey = process.env.ENCRYPTION_KEY;
  
  if (!encryptionKey) {
    throw new Error('Encryption key not configured');
  }

  // Encrypt Telegram bot token
  if (this.config.telegram && this.config.telegram.botToken && this.isModified('config.telegram.botToken')) {
    this.config.telegram.botToken = CryptoJS.AES.encrypt(
      this.config.telegram.botToken,
      encryptionKey
    ).toString();
  }

  // Encrypt email credentials
  if (this.config.email) {
    if (this.config.email.clientSecret && this.isModified('config.email.clientSecret')) {
      this.config.email.clientSecret = CryptoJS.AES.encrypt(
        this.config.email.clientSecret,
        encryptionKey
      ).toString();
    }
    if (this.config.email.refreshToken && this.isModified('config.email.refreshToken')) {
      this.config.email.refreshToken = CryptoJS.AES.encrypt(
        this.config.email.refreshToken,
        encryptionKey
      ).toString();
    }
    if (this.config.email.accessToken && this.isModified('config.email.accessToken')) {
      this.config.email.accessToken = CryptoJS.AES.encrypt(
        this.config.email.accessToken,
        encryptionKey
      ).toString();
    }
  }
});

// Method to decrypt sensitive data
integrationSchema.methods.getDecryptedConfig = function () {
  const encryptionKey = process.env.ENCRYPTION_KEY;
  const decryptedConfig = JSON.parse(JSON.stringify(this.config));

  if (decryptedConfig.telegram && decryptedConfig.telegram.botToken) {
    decryptedConfig.telegram.botToken = CryptoJS.AES.decrypt(
      decryptedConfig.telegram.botToken,
      encryptionKey
    ).toString(CryptoJS.enc.Utf8);
  }

  if (decryptedConfig.email) {
    if (decryptedConfig.email.clientSecret) {
      decryptedConfig.email.clientSecret = CryptoJS.AES.decrypt(
        decryptedConfig.email.clientSecret,
        encryptionKey
      ).toString(CryptoJS.enc.Utf8);
    }
    if (decryptedConfig.email.refreshToken) {
      decryptedConfig.email.refreshToken = CryptoJS.AES.decrypt(
        decryptedConfig.email.refreshToken,
        encryptionKey
      ).toString(CryptoJS.enc.Utf8);
    }
    if (decryptedConfig.email.accessToken) {
      decryptedConfig.email.accessToken = CryptoJS.AES.decrypt(
        decryptedConfig.email.accessToken,
        encryptionKey
      ).toString(CryptoJS.enc.Utf8);
    }
  }

  return decryptedConfig;
};

// Method to mark sync
integrationSchema.methods.markSync = async function (success = true) {
  this.lastSync = Date.now();
  this.syncCount += 1;
  
  if (!success) {
    this.errorCount += 1;
  }
  
  await this.save();
};

// Method to log error
integrationSchema.methods.logError = async function (errorMessage) {
  this.lastError = {
    message: errorMessage,
    timestamp: Date.now(),
  };
  this.errorCount += 1;
  await this.save();
};

const Integration = mongoose.model('Integration', integrationSchema);

export default Integration;
