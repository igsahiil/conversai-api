import mongoose from 'mongoose';

const aiTokenTransactionSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      index: true,
    },
    accountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AITokenAccount',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['purchase', 'usage', 'adjustment'],
      required: true,
      index: true,
    },
    tokens: {
      type: Number,
      required: true,
      min: 0,
    },
    balanceAfterTokens: {
      type: Number,
      required: true,
      min: 0,
    },
    referenceType: String,
    referenceId: String,
    description: String,
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

aiTokenTransactionSchema.index({ clientId: 1, createdAt: -1 });

const AITokenTransaction = mongoose.model('AITokenTransaction', aiTokenTransactionSchema);

export default AITokenTransaction;
