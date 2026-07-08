import mongoose from 'mongoose';

const messageBillingRateSchema = new mongoose.Schema(
  {
    countryCode: {
      type: String,
      required: true,
      uppercase: true,
      default: 'IN',
      index: true,
    },
    category: {
      type: String,
      enum: ['MARKETING', 'UTILITY', 'AUTHENTICATION', 'SERVICE'],
      required: true,
      index: true,
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true,
    },
    metaRatePaise: {
      type: Number,
      required: true,
      min: 0,
    },
    customerRatePaise: {
      type: Number,
      required: true,
      min: 0,
    },
    markupPaise: {
      type: Number,
      default: 0,
      min: 0,
    },
    effectiveFrom: {
      type: Date,
      default: Date.now,
      index: true,
    },
    effectiveTo: Date,
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    metadata: mongoose.Schema.Types.Mixed,
  },
  { timestamps: true }
);

messageBillingRateSchema.index({ countryCode: 1, category: 1, effectiveFrom: -1 });

const MessageBillingRate = mongoose.model('MessageBillingRate', messageBillingRateSchema);

export default MessageBillingRate;
