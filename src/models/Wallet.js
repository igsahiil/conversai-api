import mongoose from 'mongoose';

const walletSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      unique: true,
      index: true,
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true,
    },
    balancePaise: {
      type: Number,
      default: 0,
      min: 0,
    },
    reservedPaise: {
      type: Number,
      default: 0,
      min: 0,
    },
    lowBalanceThresholdPaise: {
      type: Number,
      default: 50000,
      min: 0,
    },
    status: {
      type: String,
      enum: ['active', 'suspended'],
      default: 'active',
      index: true,
    },
  },
  { timestamps: true }
);

walletSchema.virtual('usableBalancePaise').get(function () {
  return Math.max(0, this.balancePaise - this.reservedPaise);
});

walletSchema.set('toJSON', { virtuals: true });
walletSchema.set('toObject', { virtuals: true });

const Wallet = mongoose.model('Wallet', walletSchema);

export default Wallet;
