import mongoose from 'mongoose';

const loginEventSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      index: true,
    },
    identifier: String,
    provider: {
      type: String,
      enum: ['password', 'google', 'totp', 'backup_code'],
      default: 'password',
    },
    status: {
      type: String,
      enum: ['success', 'failed', 'challenge'],
      required: true,
    },
    reason: String,
    ipAddress: String,
    userAgent: String,
  },
  { timestamps: true }
);

const LoginEvent = mongoose.model('LoginEvent', loginEventSchema);

export default LoginEvent;
