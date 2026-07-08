import mongoose from 'mongoose';
import encryptionService from '../utils/encryption.js';

const messageSchema = new mongoose.Schema(
  {
    from: {
      type: String,
      required: [true, 'Please provide sender number'],
      trim: true,
    },
    to: {
      type: String,
      required: [true, 'Please provide recipient number'],
      trim: true,
    },
    content: {
      type: String,
      required: [true, 'Please provide message content'],
    },
    type: {
      type: String,
      enum: [
        'text', 
        'image', 
        'video', 
        'document', 
        'audio', 
        'location', 
        'contact', 
        'template',
        'interactive',
        'reaction',
        'sticker',
        'button',
        'list'
      ],
      default: 'text',
    },
    status: {
      type: String,
      enum: ['queued', 'sent', 'delivered', 'read', 'failed'],
      default: 'queued',
    },
    direction: {
      type: String,
      enum: ['inbound', 'outbound'],
      required: true,
    },
    templateId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Template',
      default: null,
    },
    phoneNumberId: {
      type: String,
      required: true,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      default: null,
    },
    whatsappMessageId: {
      type: String,
      unique: true,
      sparse: true,
    },
    quotedMessageId: {
      type: String,
      default: null,
    },
    media: {
      url: String,
      mimeType: String,
      filename: String,
      size: Number,
      caption: String,
    },
    scheduledAt: {
      type: Date,
      default: null,
    },
    sentAt: {
      type: Date,
      default: null,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    readAt: {
      type: Date,
      default: null,
    },
    failedAt: {
      type: Date,
      default: null,
    },
    errorMessage: {
      type: String,
      default: null,
    },
    errorCode: {
      type: String,
      default: null,
    },
    retryCount: {
      type: Number,
      default: 0,
    },
    metadata: {
      campaign: String,
      tags: [String],
      customData: mongoose.Schema.Types.Mixed,
      isBotMessage: Boolean,
      source: String,
      interactiveType: String, // 'buttons' or 'list'
      buttons: [mongoose.Schema.Types.Mixed], // Array of button objects
      sections: [mongoose.Schema.Types.Mixed], // Array of list section objects
      buttonText: String, // Text for list button
      templateName: String,
      templateLanguage: String,
      templateComponents: [mongoose.Schema.Types.Mixed],
      flowResponse: mongoose.Schema.Types.Mixed,
      whatsappFlowId: String,
      whatsappFlowName: String,
      billing: mongoose.Schema.Types.Mixed,
      // Local media storage fields
      localMediaUrl: String,
      localMediaPath: String,
      localMediaSavedAt: Date,
    },
    // Bot flow information
    botFlow: {
      executionId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'BotFlowExecution',
      },
      flowId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'BotFlow',
      },
      stepId: String,
      stepName: String,
      stepType: String,
      isAutomated: Boolean,
    },
    cost: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes for better query performance
messageSchema.index({ from: 1, to: 1 });
messageSchema.index({ status: 1 });
messageSchema.index({ clientId: 1 });
messageSchema.index({ numberId: 1 });
messageSchema.index({ scheduledAt: 1 });
messageSchema.index({ createdAt: -1 });

// Encrypt sensitive message data before saving
messageSchema.pre('save', function () {
  // Encrypt 'from' phone number (PII)
  if (this.isModified('from') && this.from) {
    if (!this.from.startsWith('U2FsdGVkX1')) {
      this.from = encryptionService.encrypt(this.from);
    }
  }

  // Encrypt 'to' phone number (PII)
  if (this.isModified('to') && this.to) {
    if (!this.to.startsWith('U2FsdGVkX1')) {
      this.to = encryptionService.encrypt(this.to);
    }
  }

  // Encrypt message content (Privacy)
  if (this.isModified('content') && this.content) {
    if (!this.content.startsWith('U2FsdGVkX1')) {
      this.content = encryptionService.encrypt(this.content);
    }
  }

  // Encrypt media caption (may contain sensitive info)
  if (this.media && this.isModified('media.caption') && this.media.caption) {
    if (!this.media.caption.startsWith('U2FsdGVkX1')) {
      this.media.caption = encryptionService.encrypt(this.media.caption);
    }
  }
});

// Method to mark as sent
messageSchema.methods.markAsSent = async function (whatsappMessageId) {
  this.status = 'sent';
  this.sentAt = Date.now();
  this.whatsappMessageId = whatsappMessageId;
  await this.save();
};

// Method to mark as delivered
messageSchema.methods.markAsDelivered = async function () {
  this.status = 'delivered';
  this.deliveredAt = Date.now();
  await this.save();
};

// Method to mark as read
messageSchema.methods.markAsRead = async function () {
  this.status = 'read';
  this.readAt = Date.now();
  await this.save();
};

// Method to mark as failed
messageSchema.methods.markAsFailed = async function (errorMessage, errorCode) {
  this.status = 'failed';
  this.failedAt = Date.now();
  this.errorMessage = errorMessage;
  this.errorCode = errorCode;
  await this.save();
};

// Method to get decrypted message data
messageSchema.methods.getDecryptedData = function () {
  try {
    const decrypted = this.toObject();
    
    // Decrypt 'from' phone number
    if (decrypted.from) {
      decrypted.from = encryptionService.decrypt(decrypted.from);
    }
    
    // Decrypt 'to' phone number
    if (decrypted.to) {
      decrypted.to = encryptionService.decrypt(decrypted.to);
    }
    
    // Decrypt message content
    if (decrypted.content) {
      decrypted.content = encryptionService.decrypt(decrypted.content);
    }
    
    // Decrypt media caption
    if (decrypted.media && decrypted.media.caption) {
      decrypted.media.caption = encryptionService.decrypt(decrypted.media.caption);
    }
    
    return decrypted;
  } catch (error) {
    throw new Error('Failed to decrypt message data');
  }
};

const Message = mongoose.model('Message', messageSchema);

export default Message;
