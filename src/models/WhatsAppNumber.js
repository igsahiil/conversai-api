import mongoose from 'mongoose';

const whatsAppNumberSchema = new mongoose.Schema(
  {
    phoneNumber: {
      type: String,
      required: [true, 'Please provide a phone number'],
      unique: true,
      trim: true,
    },
    name: {
      type: String,
      required: [true, 'Please provide a name for this number'],
      trim: true,
    },
    status: {
      type: String,
      enum: ['active', 'pending', 'disconnected', 'suspended'],
      default: 'pending',
    },
    type: {
      type: String,
      enum: ['Business', 'Personal'],
      default: 'Business',
    },
    region: {
      type: String,
      required: true,
      trim: true,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    whatsappBusinessAccountId: {
      type: String,
      required: false,
    },
    phoneNumberId: {
      type: String,
      required: false,
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
    calling: {
      enabled: {
        type: Boolean,
        default: false,
      },
      inboundAllowed: {
        type: Boolean,
        default: true,
      },
      outboundAllowed: {
        type: Boolean,
        default: true,
      },
      queueAvailable: {
        type: Boolean,
        default: true,
      },
      lastEligibilityStatus: {
        type: String,
        enum: ['unknown', 'eligible', 'ineligible', 'error'],
        default: 'unknown',
      },
      lastEligibilityError: {
        type: String,
        default: null,
      },
      lastCheckedAt: {
        type: Date,
        default: null,
      },
    },
    verificationCode: {
      type: String,
      select: false,
    },
    messagesToday: {
      type: Number,
      default: 0,
    },
    messagesThisMonth: {
      type: Number,
      default: 0,
    },
    totalMessages: {
      type: Number,
      default: 0,
    },
    queueSize: {
      type: Number,
      default: 0,
    },
    lastSync: {
      type: Date,
      default: null,
    },
    settings: {
      autoReply: { type: Boolean, default: false },
      autoReplyMessage: { type: String, default: '' },
      businessHours: {
        enabled: { type: Boolean, default: false },
        timezone: { type: String, default: 'UTC' },
        schedule: {
          monday: { start: String, end: String, enabled: Boolean },
          tuesday: { start: String, end: String, enabled: Boolean },
          wednesday: { start: String, end: String, enabled: Boolean },
          thursday: { start: String, end: String, enabled: Boolean },
          friday: { start: String, end: String, enabled: Boolean },
          saturday: { start: String, end: String, enabled: Boolean },
          sunday: { start: String, end: String, enabled: Boolean },
        },
      },
    },
    metadata: {
      displayName: String,
      about: String,
      profilePicture: String,
      verifiedName: String,
      quality: String,
      platformType: String,
      codeVerificationStatus: String,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
whatsAppNumberSchema.index({ clientId: 1 });
whatsAppNumberSchema.index({ status: 1 });
whatsAppNumberSchema.index(
  { clientId: 1, isDefault: 1 },
  { unique: true, partialFilterExpression: { isDefault: true } }
);

// Method to increment message count
whatsAppNumberSchema.methods.incrementMessageCount = async function () {
  this.messagesToday += 1;
  this.messagesThisMonth += 1;
  this.totalMessages += 1;
  this.lastSync = Date.now();
  await this.save();
};

// Method to reset daily count
whatsAppNumberSchema.methods.resetDailyCount = async function () {
  this.messagesToday = 0;
  await this.save();
};

// Method to reset monthly count
whatsAppNumberSchema.methods.resetMonthlyCount = async function () {
  this.messagesThisMonth = 0;
  await this.save();
};

const WhatsAppNumber = mongoose.model('WhatsAppNumber', whatsAppNumberSchema);

export default WhatsAppNumber;
