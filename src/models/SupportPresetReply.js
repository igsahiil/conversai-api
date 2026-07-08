import mongoose from 'mongoose';

const supportPresetReplySchema = new mongoose.Schema(
  {
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SupportCategory',
      default: null,
      index: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    message: { type: String, required: true, trim: true, maxlength: 5000 },
    placement: { type: Number, default: 0, index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

supportPresetReplySchema.index({ isActive: 1, placement: 1, title: 1 });

export default mongoose.model('SupportPresetReply', supportPresetReplySchema);
