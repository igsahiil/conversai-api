import mongoose from 'mongoose';

const flowWebhookSchema = new mongoose.Schema(
  {
    flowId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'VisualBotFlow',
      required: true,
      index: true,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    nodeId: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
    url: {
      type: String,
      required: true,
    },
    method: {
      type: String,
      enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      default: 'POST',
    },
    headers: {
      type: Map,
      of: String,
    },
    body: mongoose.Schema.Types.Mixed,
    timeout: {
      type: Number,
      default: 10000, // 10 seconds
    },
    retryConfig: {
      enabled: {
        type: Boolean,
        default: false,
      },
      maxRetries: {
        type: Number,
        default: 3,
      },
      retryDelay: {
        type: Number,
        default: 1000, // 1 second
      },
    },
    // Response handling
    responseMapping: {
      type: Map,
      of: String, // Map response fields to session variables
    },
    successCondition: {
      field: String,
      operator: String,
      value: mongoose.Schema.Types.Mixed,
    },
    // Analytics
    analytics: {
      totalCalls: {
        type: Number,
        default: 0,
      },
      successfulCalls: {
        type: Number,
        default: 0,
      },
      failedCalls: {
        type: Number,
        default: 0,
      },
      averageResponseTime: {
        type: Number,
        default: 0,
      },
      lastCalled: Date,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
flowWebhookSchema.index({ flowId: 1, nodeId: 1 });
flowWebhookSchema.index({ clientId: 1, isActive: 1 });

const FlowWebhook = mongoose.model('FlowWebhook', flowWebhookSchema);

export default FlowWebhook;
