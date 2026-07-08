import mongoose from 'mongoose';

const userSessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    refreshTokenHash: {
      type: String,
      required: true,
      index: true,
    },
    ipAddress: String,
    userAgent: String,
    deviceLabel: String,
    provider: {
      type: String,
      enum: ['password', 'google', 'totp', 'backup_code'],
      default: 'password',
    },
    lastActiveAt: {
      type: Date,
      default: Date.now,
    },
    revokedAt: Date,
  },
  { timestamps: true }
);

const UserSession = mongoose.model('UserSession', userSessionSchema);

export default UserSession;
