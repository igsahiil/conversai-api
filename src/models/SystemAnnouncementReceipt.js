import mongoose from 'mongoose';

const systemAnnouncementReceiptSchema = new mongoose.Schema(
  {
    announcementId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SystemAnnouncement',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
    dismissedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

systemAnnouncementReceiptSchema.index(
  { announcementId: 1, userId: 1 },
  { unique: true }
);

const SystemAnnouncementReceipt = mongoose.model(
  'SystemAnnouncementReceipt',
  systemAnnouncementReceiptSchema
);

export default SystemAnnouncementReceipt;
