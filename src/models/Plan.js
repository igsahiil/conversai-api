import mongoose from 'mongoose';

const planSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Plan name is required'],
      unique: true,
      trim: true,
      enum: ['Free', 'Starter', 'Growth', 'Pro', 'Business', 'Enterprise'],
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      required: true,
    },
    price: {
      monthly: {
        type: Number,
        required: true,
        default: 0,
      },
      yearly: {
        type: Number,
        required: true,
        default: 0,
      },
      currency: {
        type: String,
        default: 'USD',
      },
    },
    features: {
      // Messaging limits
      messagesPerMonth: {
        type: Number,
        required: true,
        default: 1000,
      },
      conversationsPerMonth: {
        type: Number,
        default: -1, // -1 means unlimited
      },
      
      // WhatsApp numbers
      whatsappNumbers: {
        type: Number,
        required: true,
        default: 1,
      },

      // Business workspaces/accounts
      businesses: {
        type: Number,
        required: true,
        default: 1,
      },
      
      // Team & users
      teamMembers: {
        type: Number,
        required: true,
        default: 1,
      },
      
      // Templates
      templates: {
        type: Number,
        default: -1, // -1 means unlimited
      },
      
      // Contacts
      contacts: {
        type: Number,
        default: -1,
      },
      
      // Integrations
      integrations: {
        type: Number,
        default: 5,
      },
      
      // API access
      apiAccess: {
        type: Boolean,
        default: false,
      },
      apiCallsPerDay: {
        type: Number,
        default: 1000,
      },
      
      // Webhooks
      webhooks: {
        type: Number,
        default: 1,
      },
      
      // Advanced features
      customBranding: {
        type: Boolean,
        default: false,
      },
      advancedAnalytics: {
        type: Boolean,
        default: false,
      },
      prioritySupport: {
        type: Boolean,
        default: false,
      },
      chatbotBuilder: {
        type: Boolean,
        default: false,
      },
      broadcastMessages: {
        type: Boolean,
        default: false,
      },
      autoResponders: {
        type: Boolean,
        default: false,
      },
      scheduledMessages: {
        type: Boolean,
        default: false,
      },
      bulkMessaging: {
        type: Boolean,
        default: false,
      },
      
      // Storage
      mediaStorage: {
        type: String, // e.g., "1GB", "10GB", "100GB"
        default: '1GB',
      },
      
      // Reporting
      exportData: {
        type: Boolean,
        default: false,
      },
      customReports: {
        type: Boolean,
        default: false,
      },
    },
    limits: {
      // Rate limits
      messagesPerSecond: {
        type: Number,
        default: 10,
      },
      messagesPerMinute: {
        type: Number,
        default: 60,
      },
      
      // Broadcast limits
      broadcastRecipientsPerMessage: {
        type: Number,
        default: 100,
      },
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isPopular: {
      type: Boolean,
      default: false,
    },
    trialDays: {
      type: Number,
      default: 0,
    },
    order: {
      type: Number,
      default: 0,
    },
    metadata: {
      type: Map,
      of: String,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
// planSchema.index({ name: 1 }); // Removed - name already has unique: true which creates an index
planSchema.index({ isActive: 1 });

// Virtual for monthly savings on yearly plan
planSchema.virtual('yearlySavings').get(function () {
  const monthlyTotal = this.price.monthly * 12;
  return monthlyTotal - this.price.yearly;
});

// Method to check if feature is available
planSchema.methods.hasFeature = function (feature) {
  return this.features[feature] === true || this.features[feature] > 0;
};

// Method to check if limit is reached
planSchema.methods.checkLimit = function (feature, currentUsage) {
  const limit = this.features[feature];
  if (limit === -1) return { allowed: true, unlimited: true };
  return {
    allowed: currentUsage < limit,
    unlimited: false,
    remaining: Math.max(0, limit - currentUsage),
    limit,
  };
};

const Plan = mongoose.model('Plan', planSchema);

export default Plan;
