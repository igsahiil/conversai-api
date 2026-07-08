import mongoose from 'mongoose';

const conversationEventSchema = new mongoose.Schema(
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
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: [
        'message',
        'assignment',
        'status',
        'priority',
        'note',
        'snooze',
        'campaign',
        'flow',
        'handoff',
      ],
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
      trim: true,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

conversationEventSchema.index({ conversationId: 1, createdAt: -1 });

const ConversationEvent = mongoose.model('ConversationEvent', conversationEventSchema);

export default ConversationEvent;
