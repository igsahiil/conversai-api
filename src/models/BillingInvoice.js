import mongoose from 'mongoose';

const billingInvoiceSchema = new mongoose.Schema(
  {
    clientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
    subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', index: true },
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan' },
    invoiceNumber: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ['draft', 'open', 'paid', 'failed', 'void', 'refunded'],
      default: 'open',
      index: true,
    },
    amount: { type: Number, required: true, min: 0 },
    taxAmount: { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR', uppercase: true },
    periodStart: Date,
    periodEnd: Date,
    dueDate: Date,
    paidAt: Date,
    failedAt: Date,
    retryCount: { type: Number, default: 0 },
    nextRetryAt: Date,
    paymentMethodId: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentMethod' },
    provider: String,
    gatewayInvoiceId: String,
    failureReason: String,
    metadata: mongoose.Schema.Types.Mixed,
  },
  { timestamps: true }
);

billingInvoiceSchema.index({ clientId: 1, createdAt: -1 });
billingInvoiceSchema.index({ status: 1, dueDate: 1 });

const BillingInvoice = mongoose.model('BillingInvoice', billingInvoiceSchema);

export default BillingInvoice;
