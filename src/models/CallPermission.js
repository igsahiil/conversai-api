import mongoose from 'mongoose';

const callPermissionSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      index: true,
    },
    phoneNumberId: {
      type: String,
      required: true,
      index: true,
    },
    customerPhone: {
      type: String,
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['not_requested', 'requested', 'granted', 'denied', 'expired', 'revoked'],
      default: 'not_requested',
      index: true,
    },
    requestedAt: Date,
    grantedAt: Date,
    deniedAt: Date,
    expiresAt: Date,
    requestCount: {
      type: Number,
      default: 0,
    },
    lastRequestAt: Date,
    meta: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

callPermissionSchema.index(
  { clientId: 1, phoneNumberId: 1, customerPhone: 1 },
  { unique: true }
);

callPermissionSchema.methods.isGranted = function isGranted() {
  return this.status === 'granted' && (!this.expiresAt || this.expiresAt > new Date());
};

const CallPermission = mongoose.model('CallPermission', callPermissionSchema);

export default CallPermission;
