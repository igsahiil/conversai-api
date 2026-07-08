import mongoose from 'mongoose';

const aiTokenAccountSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      unique: true,
      index: true,
    },
    purchasedTokens: {
      type: Number,
      default: 0,
      min: 0,
    },
    usedTokens: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      enum: ['active', 'exhausted'],
      default: 'exhausted',
      index: true,
    },
    lastPurchasedAt: Date,
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

aiTokenAccountSchema.virtual('availableTokens').get(function () {
  return Math.max(0, (this.purchasedTokens || 0) - (this.usedTokens || 0));
});

aiTokenAccountSchema.set('toJSON', { virtuals: true });
aiTokenAccountSchema.set('toObject', { virtuals: true });

const AITokenAccount = mongoose.model('AITokenAccount', aiTokenAccountSchema);

export default AITokenAccount;
