import mongoose from 'mongoose';
import encryptionService from '../utils/encryption.js';
import { normalizePhoneNumber } from '../utils/phoneNumber.js';

const contactSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    phoneNumber: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    phoneNumberHash: {
      type: String,
      index: true,
    },
    phoneNumberId: {
      type: String,
      default: null,
      index: true,
    },
    name: {
      type: String,
      default: null,
      trim: true,
    },
    email: {
      type: String,
      default: null,
      trim: true,
      lowercase: true,
    },
    profilePicUrl: {
      type: String,
      default: null,
    },
    tags: [
      {
        type: String,
        trim: true,
      },
    ],
    customFields: {
      type: Map,
      of: String,
      default: {},
    },
    source: {
      type: String,
      enum: ['whatsapp', 'manual', 'import', 'api', 'webhook', 'csv'],
      default: 'whatsapp',
    },
    status: {
      type: String,
      enum: ['active', 'blocked', 'archived'],
      default: 'active',
      index: true,
    },
    lastMessageAt: {
      type: Date,
      default: null,
    },
    totalMessages: {
      type: Number,
      default: 0,
    },
    notes: {
      type: String,
      default: null,
    },
    metadata: {
      whatsappName: String,
      businessName: String,
      address: String,
      city: String,
      country: String,
      timezone: String,
      language: String,
      dateOfBirth: Date,
      gender: String,
      company: String,
      jobTitle: String,
    },
    // WhatsApp Marketing Fields
    marketingOptIn: {
      status: {
        type: String,
        enum: ['opted_in', 'opted_out', 'pending', 'unknown'],
        default: 'opted_in',
        index: true,
      },
      optInDate: {
        type: Date,
        default: Date.now,
      },
      optOutDate: Date,
      optInMethod: {
        type: String,
        enum: ['whatsapp_reply', 'manual', 'import', 'api', 'form', 'qr_code'],
        default: 'manual',
      },
      consentText: String,
    },
    segments: [
      {
        type: String,
        trim: true,
        index: true,
      },
    ],
    lists: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'ContactList',
      },
    ],
    lifecycleStage: {
      type: String,
      enum: ['lead', 'prospect', 'customer', 'vip', 'churned', 'inactive'],
      default: 'lead',
      index: true,
    },
    leadScore: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    // Marketing Preferences
    preferences: {
      communicationFrequency: {
        type: String,
        enum: ['daily', 'weekly', 'monthly', 'as_needed'],
        default: 'as_needed',
      },
      preferredLanguage: {
        type: String,
        default: 'en',
      },
      interests: [String],
      doNotDisturb: {
        enabled: {
          type: Boolean,
          default: false,
        },
        startTime: String,
        endTime: String,
      },
    },
    // Campaign & Engagement Metrics
    campaignMetrics: {
      totalCampaignsSent: {
        type: Number,
        default: 0,
      },
      totalCampaignsOpened: {
        type: Number,
        default: 0,
      },
      totalCampaignsClicked: {
        type: Number,
        default: 0,
      },
      lastCampaignSentAt: Date,
      lastCampaignOpenedAt: Date,
      lastCampaignClickedAt: Date,
    },
    engagementScore: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    // Purchase & Revenue Data
    purchaseData: {
      totalPurchases: {
        type: Number,
        default: 0,
      },
      totalRevenue: {
        type: Number,
        default: 0,
      },
      averageOrderValue: {
        type: Number,
        default: 0,
      },
      lastPurchaseDate: Date,
      lastPurchaseAmount: Number,
      currency: {
        type: String,
        default: 'USD',
      },
    },
    // Additional Marketing Fields
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    lastContactedAt: Date,
    nextFollowUpDate: Date,
    isVIP: {
      type: Boolean,
      default: false,
      index: true,
    },
    unsubscribeReason: String,
    bounceStatus: {
      type: String,
      enum: ['none', 'soft', 'hard'],
      default: 'none',
    },
  },
  {
    timestamps: true,
  }
);

// One contact per customer phone per WhatsApp number.
contactSchema.index(
  { clientId: 1, phoneNumberId: 1, phoneNumberHash: 1 },
  { unique: true, partialFilterExpression: { phoneNumberId: { $type: 'string' } } }
);
contactSchema.index({ clientId: 1, phoneNumberHash: 1 });

// Index for searching
contactSchema.index({ name: 'text', phoneNumber: 'text' });

// Encrypt PII fields before saving
contactSchema.pre('save', function () {
  // Encrypt phoneNumber and generate hash for searching
  if (this.isModified('phoneNumber') && this.phoneNumber) {
    if (!this.phoneNumber.startsWith('U2FsdGVkX1')) {
      this.phoneNumber = normalizePhoneNumber(this.phoneNumber);
      // Generate hash before encrypting (for searchable lookups)
      this.phoneNumberHash = encryptionService.hash(this.phoneNumber);
      // Encrypt the phone number
      this.phoneNumber = encryptionService.encrypt(this.phoneNumber);
    }
  }

  // Encrypt email
  if (this.isModified('email') && this.email) {
    if (!this.email.startsWith('U2FsdGVkX1')) {
      this.email = encryptionService.encrypt(this.email);
    }
  }

  // Encrypt metadata fields
  if (this.metadata) {
    if (this.isModified('metadata.address') && this.metadata.address) {
      if (!this.metadata.address.startsWith('U2FsdGVkX1')) {
        this.metadata.address = encryptionService.encrypt(this.metadata.address);
      }
    }
    if (this.isModified('metadata.city') && this.metadata.city) {
      if (!this.metadata.city.startsWith('U2FsdGVkX1')) {
        this.metadata.city = encryptionService.encrypt(this.metadata.city);
      }
    }
    if (this.isModified('metadata.company') && this.metadata.company) {
      if (!this.metadata.company.startsWith('U2FsdGVkX1')) {
        this.metadata.company = encryptionService.encrypt(this.metadata.company);
      }
    }
    if (this.isModified('metadata.jobTitle') && this.metadata.jobTitle) {
      if (!this.metadata.jobTitle.startsWith('U2FsdGVkX1')) {
        this.metadata.jobTitle = encryptionService.encrypt(this.metadata.jobTitle);
      }
    }
  }
});

// Methods
contactSchema.methods.updateLastMessage = async function () {
  this.lastMessageAt = new Date();
  this.totalMessages += 1;
  
  // Fix invalid marketingOptIn.status if it's a boolean instead of string
  if (this.marketingOptIn && typeof this.marketingOptIn.status === 'boolean') {
    this.marketingOptIn.status = this.marketingOptIn.status ? 'opted_in' : 'opted_out';
  }
  
  await this.save();
};

contactSchema.methods.updateName = async function (name) {
  if (name && !this.name) {
    this.name = name;
    await this.save();
  }
};

contactSchema.methods.updateProfilePic = async function (url) {
  if (url && !this.profilePicUrl) {
    this.profilePicUrl = url;
    await this.save();
  }
};

contactSchema.methods.block = async function () {
  this.status = 'blocked';
  await this.save();
};

contactSchema.methods.unblock = async function () {
  this.status = 'active';
  await this.save();
};

contactSchema.methods.archive = async function () {
  this.status = 'archived';
  await this.save();
};

contactSchema.methods.unarchive = async function () {
  this.status = 'active';
  await this.save();
};

// Marketing Methods
contactSchema.methods.optIn = async function (method = 'manual', consentText = null) {
  this.marketingOptIn.status = 'opted_in';
  this.marketingOptIn.optInDate = new Date();
  this.marketingOptIn.optInMethod = method;
  if (consentText) {
    this.marketingOptIn.consentText = consentText;
  }
  await this.save();
};

contactSchema.methods.optOut = async function (reason = null) {
  this.marketingOptIn.status = 'opted_out';
  this.marketingOptIn.optOutDate = new Date();
  if (reason) {
    this.unsubscribeReason = reason;
  }
  await this.save();
};

contactSchema.methods.addToSegment = async function (segment) {
  if (!this.segments.includes(segment)) {
    this.segments.push(segment);
    await this.save();
  }
};

contactSchema.methods.removeFromSegment = async function (segment) {
  this.segments = this.segments.filter(s => s !== segment);
  await this.save();
};

contactSchema.methods.addTag = async function (tag) {
  if (!this.tags.includes(tag)) {
    this.tags.push(tag);
    await this.save();
  }
};

contactSchema.methods.removeTag = async function (tag) {
  this.tags = this.tags.filter(t => t !== tag);
  await this.save();
};

contactSchema.methods.updateLifecycleStage = async function (stage) {
  this.lifecycleStage = stage;
  await this.save();
};

contactSchema.methods.incrementCampaignSent = async function () {
  this.campaignMetrics.totalCampaignsSent += 1;
  this.campaignMetrics.lastCampaignSentAt = new Date();
  await this.save();
};

contactSchema.methods.incrementCampaignOpened = async function () {
  this.campaignMetrics.totalCampaignsOpened += 1;
  this.campaignMetrics.lastCampaignOpenedAt = new Date();
  await this.save();
};

contactSchema.methods.incrementCampaignClicked = async function () {
  this.campaignMetrics.totalCampaignsClicked += 1;
  this.campaignMetrics.lastCampaignClickedAt = new Date();
  await this.save();
};

contactSchema.methods.recordPurchase = async function (amount, currency = 'USD') {
  this.purchaseData.totalPurchases += 1;
  this.purchaseData.totalRevenue += amount;
  this.purchaseData.lastPurchaseDate = new Date();
  this.purchaseData.lastPurchaseAmount = amount;
  this.purchaseData.currency = currency;
  this.purchaseData.averageOrderValue = this.purchaseData.totalRevenue / this.purchaseData.totalPurchases;
  await this.save();
};

contactSchema.methods.calculateEngagementScore = function () {
  let score = 0;
  
  if (this.totalMessages > 0) score += 20;
  if (this.totalMessages > 10) score += 10;
  if (this.totalMessages > 50) score += 10;
  
  if (this.campaignMetrics.totalCampaignsOpened > 0) score += 15;
  if (this.campaignMetrics.totalCampaignsClicked > 0) score += 20;
  
  if (this.purchaseData.totalPurchases > 0) score += 25;
  
  const daysSinceLastMessage = this.lastMessageAt 
    ? Math.floor((Date.now() - this.lastMessageAt) / (1000 * 60 * 60 * 24))
    : 999;
  
  if (daysSinceLastMessage < 7) score += 10;
  else if (daysSinceLastMessage < 30) score += 5;
  else if (daysSinceLastMessage > 90) score -= 20;
  
  this.engagementScore = Math.max(0, Math.min(100, score));
  return this.engagementScore;
};

// Method to get decrypted contact data
contactSchema.methods.getDecryptedData = function () {
  try {
    const decrypted = this.toObject();
    
    // Decrypt phoneNumber
    if (decrypted.phoneNumber) {
      decrypted.phoneNumber = encryptionService.decrypt(decrypted.phoneNumber);
    }
    
    // Decrypt email
    if (decrypted.email) {
      decrypted.email = encryptionService.decrypt(decrypted.email);
    }
    
    // Decrypt metadata fields
    if (decrypted.metadata) {
      if (decrypted.metadata.address) {
        decrypted.metadata.address = encryptionService.decrypt(decrypted.metadata.address);
      }
      if (decrypted.metadata.city) {
        decrypted.metadata.city = encryptionService.decrypt(decrypted.metadata.city);
      }
      if (decrypted.metadata.company) {
        decrypted.metadata.company = encryptionService.decrypt(decrypted.metadata.company);
      }
      if (decrypted.metadata.jobTitle) {
        decrypted.metadata.jobTitle = encryptionService.decrypt(decrypted.metadata.jobTitle);
      }
    }
    
    return decrypted;
  } catch (error) {
    throw new Error('Failed to decrypt contact data');
  }
};

// Static method to find or create contact
contactSchema.statics.findOrCreate = async function (clientId, phoneNumber, additionalData = {}) {
  const normalizedPhoneNumber = normalizePhoneNumber(phoneNumber);
  const whatsappName = additionalData.metadata?.whatsappName || null;
  const resolvedName = additionalData.name || whatsappName || null;
  // Generate hash of phone number for searching (deterministic)
  const phoneNumberHash = encryptionService.hash(normalizedPhoneNumber);
  const phoneNumberId = additionalData.phoneNumberId || null;
  
  // Search using phone number hash
  let contact = await this.findOne(
    phoneNumberId
      ? { clientId, phoneNumberId, phoneNumberHash }
      : { clientId, phoneNumberHash }
  );

  if (!contact) {
    // Create new contact (phoneNumber will be encrypted and hash generated by pre-save hook)
    contact = await this.create({
      clientId,
      phoneNumber: normalizedPhoneNumber,
      phoneNumberHash, // Set hash explicitly to avoid issues
      phoneNumberId,
      ...additionalData,
      name: resolvedName,
    });
  } else {
    if (phoneNumberId && !contact.phoneNumberId) {
      contact.phoneNumberId = phoneNumberId;
    }
    // Update name if provided and contact doesn't have one
    if (resolvedName && !contact.name) {
      contact.name = resolvedName;
    }
    
    // Update profile pic if provided and contact doesn't have one
    if (additionalData.profilePicUrl && !contact.profilePicUrl) {
      contact.profilePicUrl = additionalData.profilePicUrl;
    }

    // Update whatsapp name in metadata
    if (additionalData.metadata?.whatsappName) {
      contact.metadata = {
        ...contact.metadata,
        whatsappName: additionalData.metadata.whatsappName,
      };
    }

    await contact.save();
  }

  return contact;
};

const Contact = mongoose.model('Contact', contactSchema);

export default Contact;
