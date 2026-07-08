import mongoose from 'mongoose';
import encryptionService from '../utils/encryption.js';

const aiSettingSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      unique: true,
      index: true,
    },
    mode: {
      type: String,
      enum: ['assist', 'hybrid'],
      default: 'hybrid',
    },
    primaryProvider: {
      type: String,
      enum: ['ollama', 'openai', 'anthropic', 'gemini'],
      default: 'ollama',
    },
    fallbackProvider: {
      type: String,
      enum: ['none', 'ollama', 'openai', 'anthropic', 'gemini'],
      default: 'ollama',
    },
    autopilot: {
      enabled: { type: Boolean, default: false },
      confidenceThreshold: { type: Number, default: 0.82 },
      allowedIntents: {
        type: [String],
        default: ['faq', 'support_general', 'product_info', 'hours', 'pricing_general'],
      },
      blockedIntents: {
        type: [String],
        default: ['billing', 'payment', 'complaint', 'refund', 'legal', 'human_request', 'unknown'],
      },
      requireKnowledgeMatch: { type: Boolean, default: true },
      blockAssignedChats: { type: Boolean, default: true },
      maxAutoRepliesPerConversation: { type: Number, default: 3 },
    },
    providers: {
      ollama: {
        baseUrl: { type: String, default: 'http://localhost:11434' },
        model: { type: String, default: 'llama3.1' },
      },
      openai: {
        apiKey: { type: String, default: '' },
        model: { type: String, default: 'gpt-4o-mini' },
      },
      anthropic: {
        apiKey: { type: String, default: '' },
        model: { type: String, default: 'claude-3-5-haiku-latest' },
      },
      gemini: {
        apiKey: { type: String, default: '' },
        model: { type: String, default: 'gemini-3.1-flash-lite' },
      },
    },
  },
  { timestamps: true }
);

aiSettingSchema.pre('save', function () {
  ['openai', 'anthropic', 'gemini'].forEach((provider) => {
    const path = `providers.${provider}.apiKey`;
    const value = this.providers?.[provider]?.apiKey;
    if (this.isModified(path) && value && !value.startsWith('U2FsdGVkX1')) {
      this.providers[provider].apiKey = encryptionService.encrypt(value);
    }
  });
});

aiSettingSchema.methods.getDecryptedProviderConfig = function (provider) {
  const config = this.providers?.[provider]?.toObject?.() || this.providers?.[provider] || {};
  if (config.apiKey) {
    config.apiKey = encryptionService.decrypt(config.apiKey);
  }
  return config;
};

aiSettingSchema.methods.toSafeObject = function () {
  const obj = this.toObject();
  ['openai', 'anthropic', 'gemini'].forEach((provider) => {
    if (obj.providers?.[provider]?.apiKey) {
      obj.providers[provider].apiKey = '***HIDDEN***';
    }
  });
  return obj;
};

aiSettingSchema.statics.getOrCreate = async function (clientId) {
  let setting = await this.findOne({ clientId });
  if (!setting) {
    setting = await this.create({ clientId });
  }
  return setting;
};

const AISetting = mongoose.model('AISetting', aiSettingSchema);

export default AISetting;
