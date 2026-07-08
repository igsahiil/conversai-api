import mongoose from 'mongoose';

const paymentMethodSchema = new mongoose.Schema(
  {
    clientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
    provider: {
      type: String,
      enum: ['razorpay', 'stripe', 'paypal', 'manual', 'bank_transfer'],
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['card', 'upi', 'netbanking', 'wallet', 'bank_account', 'paypal', 'manual'],
      default: 'manual',
    },
    label: { type: String, required: true },
    isDefault: { type: Boolean, default: false, index: true },
    status: {
      type: String,
      enum: ['active', 'disabled', 'expired', 'verification_required'],
      default: 'active',
      index: true,
    },
    externalCustomerId: String,
    externalMethodId: String,
    safeDetails: {
      brand: String,
      last4: String,
      network: String,
      expiryMonth: String,
      expiryYear: String,
      upiIdMasked: String,
      bankName: String,
    },
    billingDetails: {
      name: String,
      email: String,
      phone: String,
      address: mongoose.Schema.Types.Mixed,
    },
    metadata: mongoose.Schema.Types.Mixed,
  },
  { timestamps: true }
);

paymentMethodSchema.index({ clientId: 1, isDefault: 1 });
paymentMethodSchema.index({ provider: 1, externalMethodId: 1 });

const PaymentMethod = mongoose.model('PaymentMethod', paymentMethodSchema);

export default PaymentMethod;
