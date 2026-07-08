import mongoose from 'mongoose';
import encryptionService from '../utils/encryption.js';

const clientSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Please provide a client name'],
      trim: true,
      maxlength: [100, 'Name cannot be more than 100 characters'],
    },
    email: {
      type: String,
      required: [false, 'Please provide an email'],
      lowercase: true,
      trim: true,
      match: [
        /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/,
        'Please provide a valid email',
      ],
    },
    phone: {
      type: String,
      required: [true, 'Please provide a phone number'],
      trim: true,
    },
    website: {
      type: String,
      trim: true,
      default: null,
    },
    organizationType: {
      type: String,
      enum: ['business', 'school', 'ngo', 'healthcare', 'ecommerce', 'realestate'],
      default: 'business',
    },
    status: {
      type: String,
      enum: ['active', 'pending', 'suspended'],
      default: 'pending',
    },
    plan: {
      type: String,
      enum: ['Free', 'Starter', 'Growth', 'Pro', 'Business', 'Enterprise'],
      default: 'Free',
    },
    usageLimit: {
      type: Number,
      default: 1000, // messages per month
    },
    currentUsage: {
      type: Number,
      default: 0,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    teamMembers: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    }],
    lastActive: {
      type: Date,
      default: Date.now,
    },
    billingInfo: {
      address: String,
      city: String,
      state: String,
      country: String,
      zipCode: String,
      taxId: String,
    },
    settings: {
      notifications: {
        email: { type: Boolean, default: true },
        sms: { type: Boolean, default: false },
        webhook: { type: Boolean, default: true },
      },
      timezone: { type: String, default: 'UTC' },
      language: { type: String, default: 'en' },
    },
    whatsappConfig: {
      facebookBusinessId: {
        type: String,
        default: null,
      },
      businessAccountId: {
        type: String,
        default: null,
      },
      facebookAppId: {
        type: String,
        default: null,
      },
      facebookAppSecret: {
        type: String,
        default: null,
      },
      accessToken: {
        type: String,
        default: null,
      },
      phoneNumberId: {
        type: String,
        default: null,
      },
      webhookVerifyToken: {
        type: String,
        default: null,
      },
      isConnected: {
        type: Boolean,
        default: false,
      },
      connectedAt: {
        type: Date,
        default: null,
      },
      apiVersion: {
        type: String,
        default: 'v18.0',
      },
    },
  },
  {
    timestamps: true,
  }
);

// Index for faster queries
clientSchema.index({ email: 1 });
clientSchema.index({ status: 1 });
clientSchema.index({ userId: 1 });
clientSchema.index({ teamMembers: 1 });

// Virtual for usage percentage
clientSchema.virtual('usagePercentage').get(function () {
  return this.usageLimit > 0
    ? Math.round((this.currentUsage / this.usageLimit) * 100)
    : 0;
});

// Method to check if client has reached usage limit
clientSchema.methods.hasReachedLimit = function () {
  return this.currentUsage >= this.usageLimit;
};

// Method to increment usage
clientSchema.methods.incrementUsage = async function (count = 1) {
  this.currentUsage += count;
  this.lastActive = Date.now();
  await this.save();
};

// Method to reset monthly usage
clientSchema.methods.resetUsage = async function () {
  this.currentUsage = 0;
  await this.save();
};

// Method to check if WhatsApp is connected
clientSchema.methods.isWhatsAppConnected = function () {
  return this.whatsappConfig?.isConnected && 
         this.whatsappConfig?.businessAccountId && 
         this.whatsappConfig?.accessToken;
};

// Encrypt sensitive WhatsApp config before saving
clientSchema.pre('save', function () {
  // Encrypt accessToken
  if (this.isModified('whatsappConfig.accessToken') && this.whatsappConfig?.accessToken) {
    // Check if already encrypted (starts with 'U2FsdGVkX1' for CryptoJS)
    if (!this.whatsappConfig.accessToken.startsWith('U2FsdGVkX1')) {
      this.whatsappConfig.accessToken = encryptionService.encrypt(this.whatsappConfig.accessToken);
    }
  }

  if (this.isModified('whatsappConfig.facebookAppSecret') && this.whatsappConfig?.facebookAppSecret) {
    if (!this.whatsappConfig.facebookAppSecret.startsWith('U2FsdGVkX1')) {
      this.whatsappConfig.facebookAppSecret = encryptionService.encrypt(this.whatsappConfig.facebookAppSecret);
    }
  }
  
  // Encrypt webhookVerifyToken
  if (this.isModified('whatsappConfig.webhookVerifyToken') && this.whatsappConfig?.webhookVerifyToken) {
    if (!this.whatsappConfig.webhookVerifyToken.startsWith('U2FsdGVkX1')) {
      this.whatsappConfig.webhookVerifyToken = encryptionService.encrypt(this.whatsappConfig.webhookVerifyToken);
    }
  }
});

// Method to get WhatsApp credentials (returns encrypted values)
clientSchema.methods.getWhatsAppCredentials = function () {
  if (!this.isWhatsAppConnected()) {
    return null;
  }
  return {
    facebookBusinessId: this.whatsappConfig.facebookBusinessId,
      businessAccountId: this.whatsappConfig.businessAccountId,
      facebookAppId: this.whatsappConfig.facebookAppId,
      facebookAppSecret: this.whatsappConfig.facebookAppSecret,
      accessToken: this.whatsappConfig.accessToken,
    phoneNumberId: this.whatsappConfig.phoneNumberId,
    apiVersion: this.whatsappConfig.apiVersion || 'v18.0',
  };
};

// Method to get decrypted WhatsApp credentials
clientSchema.methods.getDecryptedWhatsAppCredentials = function () {
  if (!this.isWhatsAppConnected()) {
    return null;
  }
  
  try {
    return {
      facebookBusinessId: this.whatsappConfig.facebookBusinessId,
      businessAccountId: this.whatsappConfig.businessAccountId,
      facebookAppId: this.whatsappConfig.facebookAppId,
      facebookAppSecret: this.whatsappConfig.facebookAppSecret
        ? encryptionService.decrypt(this.whatsappConfig.facebookAppSecret)
        : null,
      accessToken: encryptionService.decrypt(this.whatsappConfig.accessToken),
      phoneNumberId: this.whatsappConfig.phoneNumberId,
      webhookVerifyToken: this.whatsappConfig.webhookVerifyToken 
        ? encryptionService.decrypt(this.whatsappConfig.webhookVerifyToken)
        : null,
      apiVersion: this.whatsappConfig.apiVersion || 'v18.0',
    };
  } catch (error) {
    throw new Error('Failed to decrypt WhatsApp credentials');
  }
};

// Method to add team member
clientSchema.methods.addTeamMember = async function (userId) {
  if (!this.teamMembers.includes(userId)) {
    this.teamMembers.push(userId);
    await this.save();
  }
};

// Method to remove team member
clientSchema.methods.removeTeamMember = async function (userId) {
  this.teamMembers = this.teamMembers.filter(
    memberId => memberId.toString() !== userId.toString()
  );
  await this.save();
};

// Method to check if user is team member
clientSchema.methods.isTeamMember = function (userId) {
  return this.teamMembers.some(
    memberId => memberId.toString() === userId.toString()
  );
};

const Client = mongoose.model('Client', clientSchema);

export default Client;
