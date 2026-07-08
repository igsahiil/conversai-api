import mongoose from 'mongoose';

const templateSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Please provide a template name'],
      trim: true,
    },
    category: {
      type: String,
      enum: ['MARKETING', 'UTILITY', 'AUTHENTICATION'],
      required: [true, 'Please provide a category'],
    },
    language: {
      type: String,
      required: [true, 'Please provide a language code'],
      default: 'en',
    },
    status: {
      type: String,
      enum: ['APPROVED', 'PENDING', 'REJECTED', 'DRAFT'],
      default: 'DRAFT',
    },
    content: {
      header: {
        type: mongoose.Schema.Types.Mixed,
        default: '',
        // Can be either:
        // - String (for TEXT headers): "Header text"
        // - Object (for MEDIA headers): { format: 'IMAGE', example: {...} }
      },
      body: {
        type: String,
        required: [true, 'Please provide template body'],
      },
      footer: {
        type: String,
      },
      buttons: [
        {
          type: {
            type: String,
            enum: ['QUICK_REPLY', 'PHONE_NUMBER', 'URL', 'FLOW'],
          },
          text: String,
          url: String,
          phoneNumber: String,
        },
      ],
    },
    variables: [
      {
        name: String,
        example: String,
        source: {
          type: String,
          enum: ['facebook', 'contact', 'custom'],
          default: 'custom',
        },
        contactField: String,
        customValue: String,
        valueType: {
          type: String,
          enum: ['text', 'url'],
          default: 'text',
        },
      },
    ],
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    whatsappTemplateId: {
      type: String,
      unique: true,
      sparse: true,
    },
    whatsappBusinessAccountId: {
      type: String,
      default: null,
      index: true,
    },
    rejectionReason: {
      type: String,
      default: null,
    },
    usageCount: {
      type: Number,
      default: 0,
    },
    lastUsed: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// One template name/language can exist in multiple WABAs for the same client.
templateSchema.index(
  { clientId: 1, whatsappBusinessAccountId: 1, name: 1, language: 1 },
  {
    unique: true,
    partialFilterExpression: { whatsappBusinessAccountId: { $type: 'string' } },
  }
);
templateSchema.index({ clientId: 1, name: 1, language: 1 });
templateSchema.index({ clientId: 1 });
templateSchema.index({ clientId: 1, whatsappBusinessAccountId: 1 });
templateSchema.index({ status: 1 });
templateSchema.index({ category: 1 });

// Method to increment usage count
templateSchema.methods.incrementUsage = async function () {
  this.usageCount += 1;
  this.lastUsed = Date.now();
  await this.save();
};

const Template = mongoose.model('Template', templateSchema);

export default Template;
