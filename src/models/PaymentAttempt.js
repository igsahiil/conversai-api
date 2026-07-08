import mongoose from 'mongoose';

const paymentAttemptSchema = new mongoose.Schema(
  {
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'BillingInvoice', required: true, index: true },
    clientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
    subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', index: true },
    paymentMethodId: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentMethod' },
    provider: {
      type: String,
      enum: ['razorpay', 'stripe', 'paypal', 'manual', 'bank_transfer'],
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['pending', 'processing', 'requires_action', 'succeeded', 'failed', 'refunded'],
      default: 'pending',
      index: true,
    },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR', uppercase: true },
    idempotencyKey: { type: String, required: true, unique: true },
    externalPaymentId: String,
    externalOrderId: String,
    failureReason: String,
    gatewayResponse: mongoose.Schema.Types.Mixed,
    attemptedAt: { type: Date, default: Date.now },
    settledAt: Date,
  },
  { timestamps: true }
);

paymentAttemptSchema.index({ provider: 1, externalPaymentId: 1 });

const PaymentAttempt = mongoose.model('PaymentAttempt', paymentAttemptSchema);

export default PaymentAttempt;
