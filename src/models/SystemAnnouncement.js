import mongoose from 'mongoose';

const systemAnnouncementSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    category: {
      type: String,
      enum: ['new_feature', 'downtime', 'system_upgrade', 'general'],
      default: 'general',
      index: true,
    },
    severity: {
      type: String,
      enum: ['info', 'warning', 'critical'],
      default: 'info',
      index: true,
    },
    status: {
      type: String,
      enum: ['draft', 'active', 'archived'],
      default: 'draft',
      index: true,
    },
    linkLabel: {
      type: String,
      trim: true,
      maxlength: 80,
      default: '',
    },
    linkUrl: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    publishStart: {
      type: Date,
      default: null,
      index: true,
    },
    publishEnd: {
      type: Date,
      default: null,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true }
);

systemAnnouncementSchema.index({ status: 1, publishStart: 1, publishEnd: 1, createdAt: -1 });

const SystemAnnouncement = mongoose.model('SystemAnnouncement', systemAnnouncementSchema);

export default SystemAnnouncement;
