import mongoose from 'mongoose';

const whatsAppFlowSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      index: true,
    },
    whatsappFlowId: {
      type: String,
      trim: true,
      sparse: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    status: {
      type: String,
      enum: ['DRAFT', 'PUBLISHED', 'DEPRECATED', 'BLOCKED', 'THROTTLED', 'UNKNOWN'],
      default: 'DRAFT',
      index: true,
    },
    category: {
      type: String,
      trim: true,
      default: 'OTHER',
    },
    endpointUri: {
      type: String,
      trim: true,
      default: '',
    },
    flowJson: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    validationErrors: [
      {
        code: String,
        message: String,
        details: mongoose.Schema.Types.Mixed,
      },
    ],
    version: {
      type: String,
      default: null,
    },
    lastSyncedAt: Date,
    publishedAt: Date,
    metadata: {
      createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
      lastModifiedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
      metaRaw: mongoose.Schema.Types.Mixed,
    },
  },
  {
    timestamps: true,
  }
);

whatsAppFlowSchema.index({ clientId: 1, name: 1 }, { unique: true });
whatsAppFlowSchema.index({ clientId: 1, whatsappFlowId: 1 });

const WhatsAppFlow = mongoose.model('WhatsAppFlow', whatsAppFlowSchema);

export default WhatsAppFlow;
