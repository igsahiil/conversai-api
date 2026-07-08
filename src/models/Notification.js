import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    type: {
      type: String,
      enum: [
        'message',
        'wallet',
        'template',
        'contact',
        'campaign',
        'system',
      ],
      default: 'system',
      index: true,
    },
    action: {
      type: String,
      enum: ['created', 'updated', 'deleted', 'submitted', 'received', 'transaction', 'failed', 'info'],
      default: 'info',
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    link: {
      type: String,
      default: '/admin/dashboard',
    },
    readAt: {
      type: Date,
      default: null,
      index: true,
    },
    metadata: mongoose.Schema.Types.Mixed,
  },
  { timestamps: true }
);

notificationSchema.index({ clientId: 1, readAt: 1, createdAt: -1 });

const Notification = mongoose.model('Notification', notificationSchema);

export default Notification;
