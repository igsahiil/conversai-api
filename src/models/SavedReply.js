import mongoose from 'mongoose';

const savedReplySchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    category: {
      type: String,
      default: 'General',
      trim: true,
      maxlength: 80,
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 4096,
    },
    variables: [
      {
        type: String,
        trim: true,
      },
    ],
    usageCount: {
      type: Number,
      default: 0,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  { timestamps: true }
);

savedReplySchema.index({ clientId: 1, title: 1 }, { unique: true });
savedReplySchema.index({ clientId: 1, category: 1, isActive: 1 });

const SavedReply = mongoose.model('SavedReply', savedReplySchema);

export default SavedReply;
