import mongoose from 'mongoose';

const addonEntitlementSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      index: true,
    },
    addonKey: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['active', 'inactive', 'expired', 'cancelled'],
      default: 'inactive',
      index: true,
    },
    pricePaise: {
      type: Number,
      default: 0,
      min: 0,
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true,
    },
    billingCycle: {
      type: String,
      enum: ['monthly', 'free'],
      default: 'free',
    },
    activatedAt: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    lastPaymentTransactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WalletTransaction',
      default: null,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

addonEntitlementSchema.index({ clientId: 1, addonKey: 1 }, { unique: true });

addonEntitlementSchema.methods.isCurrentlyActive = function () {
  if (this.status !== 'active') return false;
  if (!this.expiresAt) return true;
  return new Date(this.expiresAt) > new Date();
};

const AddonEntitlement = mongoose.model('AddonEntitlement', addonEntitlementSchema);

export default AddonEntitlement;
