import mongoose from 'mongoose';

const subscriptionSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    planId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Plan',
      required: true,
    },
    status: {
      type: String,
      enum: ['active', 'cancelled', 'expired', 'suspended', 'trial', 'past_due'],
      default: 'trial',
    },
    billingCycle: {
      type: String,
      enum: ['monthly', 'yearly'],
      default: 'monthly',
    },
    currentPeriodStart: {
      type: Date,
      required: true,
      default: Date.now,
    },
    currentPeriodEnd: {
      type: Date,
      required: true,
    },
    trialStart: {
      type: Date,
      default: null,
    },
    trialEnd: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancelAtPeriodEnd: {
      type: Boolean,
      default: false,
    },
    usage: {
      messagesSent: {
        type: Number,
        default: 0,
      },
      conversationsStarted: {
        type: Number,
        default: 0,
      },
      apiCalls: {
        type: Number,
        default: 0,
      },
      lastResetDate: {
        type: Date,
        default: Date.now,
      },
    },
    billing: {
      amount: {
        type: Number,
        required: true,
      },
      currency: {
        type: String,
        default: 'INR',
      },
      nextBillingDate: {
        type: Date,
      },
      lastBillingDate: {
        type: Date,
      },
      paymentMethod: {
        type: String,
        enum: ['card', 'bank_transfer', 'paypal', 'stripe', 'razorpay', 'manual'],
        default: 'card',
      },
      paymentStatus: {
        type: String,
        enum: ['pending', 'pending_approval', 'paid', 'failed', 'refunded'],
        default: 'pending',
      },
    },
    paymentHistory: [
      {
        amount: Number,
        currency: String,
        status: String,
        paymentMethod: String,
        transactionId: String,
        paidAt: Date,
        invoiceUrl: String,
        description: String,
      },
    ],
    stripeSubscriptionId: {
      type: String,
      default: null,
    },
    stripeCustomerId: {
      type: String,
      default: null,
    },
    metadata: {
      type: Map,
      of: String,
    },
    notes: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
subscriptionSchema.index({ clientId: 1 });
subscriptionSchema.index({ userId: 1 });
subscriptionSchema.index({ planId: 1 });
subscriptionSchema.index({ status: 1 });
subscriptionSchema.index({ currentPeriodEnd: 1 });

// Virtual for days remaining
subscriptionSchema.virtual('daysRemaining').get(function () {
  const now = new Date();
  const end = new Date(this.currentPeriodEnd);
  const diff = end - now;
  return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
});

// Virtual for is trial
subscriptionSchema.virtual('isTrial').get(function () {
  return this.status === 'trial' && this.trialEnd && new Date() < new Date(this.trialEnd);
});

// Virtual for is active
subscriptionSchema.virtual('isActive').get(function () {
  return ['active', 'trial'].includes(this.status) && new Date() < new Date(this.currentPeriodEnd);
});

// Method to check if subscription is expired
subscriptionSchema.methods.checkExpiration = function () {
  const now = new Date();
  
  // Check trial expiration
  if (this.status === 'trial' && this.trialEnd && now > new Date(this.trialEnd)) {
    return { expired: true, reason: 'trial_ended' };
  }
  
  // Check subscription expiration
  if (now > new Date(this.currentPeriodEnd)) {
    return { expired: true, reason: 'period_ended' };
  }
  
  return { expired: false };
};

// Method to check usage limits
subscriptionSchema.methods.checkUsageLimit = async function (feature) {
  const Plan = mongoose.model('Plan');
  const plan = await Plan.findById(this.planId);
  
  if (!plan) {
    throw new Error('Plan not found');
  }
  
  const featureMap = {
    messages: 'messagesPerMonth',
    conversations: 'conversationsPerMonth',
    apiCalls: 'apiCallsPerDay',
  };
  
  const planFeature = featureMap[feature];
  if (!planFeature) {
    throw new Error('Invalid feature');
  }
  
  const limit = plan.features[planFeature];
  const usageField = feature === 'messages' ? 'messagesSent' : 
                     feature === 'conversations' ? 'conversationsStarted' : 'apiCalls';
  
  const currentUsage = this.usage[usageField] || 0;
  
  if (limit === -1) {
    return { allowed: true, unlimited: true };
  }
  
  return {
    allowed: currentUsage < limit,
    unlimited: false,
    current: currentUsage,
    limit,
    remaining: Math.max(0, limit - currentUsage),
    percentage: Math.min(100, Math.round((currentUsage / limit) * 100)),
  };
};

// Method to increment usage
subscriptionSchema.methods.incrementUsage = async function (feature, amount = 1) {
  const usageField = feature === 'messages' ? 'messagesSent' : 
                     feature === 'conversations' ? 'conversationsStarted' : 'apiCalls';
  
  this.usage[usageField] = (this.usage[usageField] || 0) + amount;
  await this.save();
};

// Method to reset monthly usage
subscriptionSchema.methods.resetUsage = async function () {
  this.usage.messagesSent = 0;
  this.usage.conversationsStarted = 0;
  this.usage.apiCalls = 0;
  this.usage.lastResetDate = new Date();
  await this.save();
};

// Method to renew subscription
subscriptionSchema.methods.renew = async function () {
  const Plan = mongoose.model('Plan');
  const plan = await Plan.findById(this.planId);
  
  if (!plan) {
    throw new Error('Plan not found');
  }
  
  const now = new Date();
  this.currentPeriodStart = now;
  
  // Calculate next period end based on billing cycle
  if (this.billingCycle === 'yearly') {
    this.currentPeriodEnd = new Date(now.setFullYear(now.getFullYear() + 1));
  } else {
    this.currentPeriodEnd = new Date(now.setMonth(now.getMonth() + 1));
  }
  
  this.billing.nextBillingDate = this.currentPeriodEnd;
  this.status = 'active';
  
  // Reset usage
  await this.resetUsage();
  
  await this.save();
};

// Method to cancel subscription
subscriptionSchema.methods.cancel = async function (immediately = false) {
  this.cancelledAt = new Date();
  
  if (immediately) {
    this.status = 'cancelled';
    this.currentPeriodEnd = new Date();
  } else {
    this.cancelAtPeriodEnd = true;
  }
  
  await this.save();
};

// Method to add payment
subscriptionSchema.methods.addPayment = async function (paymentData) {
  this.paymentHistory.push({
    amount: paymentData.amount,
    currency: paymentData.currency || 'INR',
    status: paymentData.status || 'paid',
    paymentMethod: paymentData.paymentMethod,
    transactionId: paymentData.transactionId,
    paidAt: paymentData.paidAt || new Date(),
    invoiceUrl: paymentData.invoiceUrl,
    description: paymentData.description,
  });
  
  this.billing.lastBillingDate = new Date();
  this.billing.paymentStatus = paymentData.status === 'pending_approval' ? 'pending_approval' : 'paid';
  
  await this.save();
};

const Subscription = mongoose.model('Subscription', subscriptionSchema);

export default Subscription;
