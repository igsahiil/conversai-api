import mongoose from 'mongoose';
import encryptionService from '../utils/encryption.js';

const paymentProviderConfigSchema = new mongoose.Schema(
  {
    provider: {
      type: String,
      enum: ['razorpay', 'stripe', 'paypal', 'manual', 'bank_transfer'],
      required: true,
      unique: true,
      index: true,
    },
    displayName: { type: String, required: true },
    enabled: { type: Boolean, default: false, index: true },
    mode: { type: String, enum: ['test', 'live'], default: 'test' },
    credentials: {
      type: Map,
      of: String,
      default: {},
    },
    settings: {
      type: Map,
      of: mongoose.Schema.Types.Mixed,
      default: {},
    },
    webhookSecret: { type: String, default: '' },
    isConfigured: { type: Boolean, default: false },
    lastTestedAt: Date,
    lastTestStatus: String,
  },
  { timestamps: true }
);

paymentProviderConfigSchema.pre('save', function () {
  if (this.isModified('credentials') && this.credentials) {
    for (const [key, value] of this.credentials.entries()) {
      if (value && !String(value).startsWith('U2FsdGVkX1')) {
        this.credentials.set(key, encryptionService.encrypt(String(value)));
      }
    }
  }

  if (this.isModified('webhookSecret') && this.webhookSecret && !this.webhookSecret.startsWith('U2FsdGVkX1')) {
    this.webhookSecret = encryptionService.encrypt(this.webhookSecret);
  }
});

paymentProviderConfigSchema.methods.safeObject = function () {
  const obj = this.toObject();
  const credentials = obj.credentials instanceof Map
    ? Object.fromEntries(obj.credentials)
    : obj.credentials || {};
  obj.credentials = Object.fromEntries(
    Object.keys(credentials).map((key) => [key, credentials[key] ? '********' : ''])
  );
  if (obj.webhookSecret) obj.webhookSecret = '********';
  return obj;
};

paymentProviderConfigSchema.methods.getDecryptedCredentials = function () {
  const credentials = this.credentials instanceof Map
    ? Object.fromEntries(this.credentials)
    : this.credentials || {};

  return Object.fromEntries(
    Object.entries(credentials).map(([key, value]) => {
      if (!value) return [key, ''];
      try {
        return [key, encryptionService.decrypt(value)];
      } catch {
        return [key, value];
      }
    })
  );
};

paymentProviderConfigSchema.methods.getDecryptedWebhookSecret = function () {
  if (!this.webhookSecret) return '';
  try {
    return encryptionService.decrypt(this.webhookSecret);
  } catch {
    return this.webhookSecret;
  }
};

const PaymentProviderConfig = mongoose.model('PaymentProviderConfig', paymentProviderConfigSchema);

export default PaymentProviderConfig;
