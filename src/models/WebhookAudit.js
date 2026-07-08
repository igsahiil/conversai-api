import mongoose from 'mongoose';

const webhookAuditSchema = new mongoose.Schema(
  {
    object: String,
    entryId: String,
    field: String,
    phoneNumberId: { type: String, index: true },
    displayPhoneNumber: String,
    messageIds: [String],
    statusIds: [String],
    eventTypes: [String],
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      default: null,
      index: true,
    },
    status: {
      type: String,
      enum: ['received', 'processed', 'ignored', 'failed'],
      default: 'received',
      index: true,
    },
    error: String,
    payload: mongoose.Schema.Types.Mixed,
  },
  {
    timestamps: true,
  }
);

webhookAuditSchema.index({ createdAt: -1 });
webhookAuditSchema.index({ phoneNumberId: 1, createdAt: -1 });

export default mongoose.model('WebhookAudit', webhookAuditSchema);
