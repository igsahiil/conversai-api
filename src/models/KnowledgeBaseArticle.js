import mongoose from 'mongoose';

const knowledgeBaseArticleSchema = new mongoose.Schema(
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
      maxlength: 180,
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 8000,
    },
    category: {
      type: String,
      default: 'General',
      trim: true,
      maxlength: 80,
    },
    tags: [{ type: String, trim: true, maxlength: 50 }],
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  { timestamps: true }
);

knowledgeBaseArticleSchema.index({ clientId: 1, isActive: 1, category: 1 });
knowledgeBaseArticleSchema.index({ title: 'text', content: 'text', tags: 'text' });

const KnowledgeBaseArticle = mongoose.model('KnowledgeBaseArticle', knowledgeBaseArticleSchema);

export default KnowledgeBaseArticle;
