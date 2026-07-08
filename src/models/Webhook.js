import mongoose from 'mongoose';

const webhookSchema = new mongoose.Schema(
  {
    url: {
      type: String,
      required: [true, 'Please provide a webhook URL'],
      trim: true,
      match: [
        /^https?:\/\/.+/,
        'Please provide a valid URL starting with http:// or https://',
      ],
    },
    events: {
      type: [String],
      required: [true, 'Please specify at least one event'],
      enum: [
        'message.sent',
        'message.delivered',
        'message.read',
        'message.failed',
        'message.received',
        'template.approved',
        'template.rejected',
        'number.connected',
        'number.disconnected',
        'client.created',
        'client.updated',
      ],
    },
    status: {
      type: String,
      enum: ['active', 'inactive', 'failed'],
      default: 'active',
    },
    secret: {
      type: String,
      required: true,
      select: false,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    retryCount: {
      type: Number,
      default: 0,
    },
    maxRetries: {
      type: Number,
      default: 3,
    },
    lastTriggered: {
      type: Date,
      default: null,
    },
    lastSuccess: {
      type: Date,
      default: null,
    },
    lastFailure: {
      type: Date,
      default: null,
    },
    failureCount: {
      type: Number,
      default: 0,
    },
    successCount: {
      type: Number,
      default: 0,
    },
    headers: {
      type: Map,
      of: String,
      default: {},
    },
    timeout: {
      type: Number,
      default: 30000, // 30 seconds
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
webhookSchema.index({ clientId: 1 });
webhookSchema.index({ status: 1 });
webhookSchema.index({ events: 1 });

// Method to mark as triggered
webhookSchema.methods.markTriggered = async function (success = true) {
  this.lastTriggered = Date.now();
  if (success) {
    this.successCount += 1;
    this.lastSuccess = Date.now();
    this.retryCount = 0;
  } else {
    this.failureCount += 1;
    this.lastFailure = Date.now();
    this.retryCount += 1;
    
    // Disable webhook if max retries exceeded
    if (this.retryCount >= this.maxRetries) {
      this.status = 'failed';
    }
  }
  await this.save();
};

// Method to reset retry count
webhookSchema.methods.resetRetries = async function () {
  this.retryCount = 0;
  this.status = 'active';
  await this.save();
};

const Webhook = mongoose.model('Webhook', webhookSchema);

export default Webhook;
