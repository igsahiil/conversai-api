import mongoose from 'mongoose';

const supportArticleSchema = new mongoose.Schema(
  {
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SupportCategory',
      required: true,
      index: true,
    },
    question: { type: String, required: true, trim: true, maxlength: 240 },
    answer: { type: String, required: true, trim: true, maxlength: 5000 },
    tags: [{ type: String, trim: true, maxlength: 40 }],
    placement: { type: Number, default: 0, index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

supportArticleSchema.index({ categoryId: 1, isActive: 1, placement: 1 });
supportArticleSchema.index({ question: 'text', answer: 'text', tags: 'text' });

export default mongoose.model('SupportArticle', supportArticleSchema);
