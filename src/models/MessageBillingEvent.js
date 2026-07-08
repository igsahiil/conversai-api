import mongoose from 'mongoose';

const messageBillingEventSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      index: true,
    },
    messageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Message',
      index: true,
    },
    whatsappMessageId: {
      type: String,
      index: true,
    },
    walletId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Wallet',
      required: true,
    },
    reserveTransactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WalletTransaction',
    },
    finalTransactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WalletTransaction',
    },
    category: {
      type: String,
      enum: ['MARKETING', 'UTILITY', 'AUTHENTICATION', 'SERVICE'],
      required: true,
      index: true,
    },
    countryCode: {
      type: String,
      default: 'IN',
      uppercase: true,
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true,
    },
    estimatedChargePaise: {
      type: Number,
      default: 0,
      min: 0,
    },
    finalChargePaise: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      enum: ['reserved', 'free', 'charged', 'released', 'failed'],
      default: 'reserved',
      index: true,
    },
    reason: String,
    metadata: mongoose.Schema.Types.Mixed,
  },
  { timestamps: true }
);

messageBillingEventSchema.index({ clientId: 1, createdAt: -1 });
messageBillingEventSchema.index({ whatsappMessageId: 1, status: 1 });

const MessageBillingEvent = mongoose.model('MessageBillingEvent', messageBillingEventSchema);

export default MessageBillingEvent;
