import mongoose from 'mongoose';

const supportCategorySchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    placement: { type: Number, default: 0, index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

supportCategorySchema.index({ isActive: 1, placement: 1, title: 1 });

export default mongoose.model('SupportCategory', supportCategorySchema);
