import mongoose from 'mongoose';

const replySchema = new mongoose.Schema(
  {
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    authorName: { type: String, trim: true },
    authorRole: {
      type: String,
      enum: ['client', 'super-admin'],
      required: true,
    },
    message: { type: String, required: true, trim: true, maxlength: 5000 },
  },
  { timestamps: true }
);

const supportRequestSchema = new mongoose.Schema(
  {
    clientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
    requesterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'SupportCategory', default: null },
    subject: { type: String, required: true, trim: true, maxlength: 180 },
    message: { type: String, required: true, trim: true, maxlength: 5000 },
    status: {
      type: String,
      enum: ['open', 'in_progress', 'closed', 'reopened'],
      default: 'open',
      index: true,
    },
    priority: {
      type: String,
      enum: ['low', 'normal', 'high', 'urgent'],
      default: 'normal',
      index: true,
    },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    replies: [replySchema],
    closedAt: { type: Date, default: null },
    lastReplyAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

supportRequestSchema.index({ clientId: 1, status: 1, lastReplyAt: -1 });
supportRequestSchema.index({ status: 1, priority: 1, lastReplyAt: -1 });

export default mongoose.model('SupportRequest', supportRequestSchema);
