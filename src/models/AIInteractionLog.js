import mongoose from 'mongoose';

const aiInteractionLogSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      index: true,
    },
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      default: null,
      index: true,
    },
    messageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Message',
      default: null,
    },
    action: {
      type: String,
      enum: [
        'draft_reply',
        'summarize',
        'classify',
        'extract',
        'moderate',
        'autopilot',
        'template_generate',
        'text_improve',
        'flow_suggest',
        'software_help',
      ],
      required: true,
      index: true,
    },
    provider: String,
    model: String,
    latencyMs: Number,
    confidence: Number,
    outcome: {
      type: String,
      enum: ['suggested', 'sent', 'handoff', 'blocked', 'failed'],
      default: 'suggested',
      index: true,
    },
    promptPreview: {
      type: String,
      maxlength: 500,
    },
    responsePreview: {
      type: String,
      maxlength: 1000,
    },
    usage: {
      inputTokens: Number,
      outputTokens: Number,
      costEstimate: Number,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    errorMessage: String,
  },
  { timestamps: true }
);

aiInteractionLogSchema.index({ clientId: 1, createdAt: -1 });

const AIInteractionLog = mongoose.model('AIInteractionLog', aiInteractionLogSchema);

export default AIInteractionLog;
