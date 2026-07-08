import mongoose from 'mongoose';
import crypto from 'crypto';

const apiKeySchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      select: false,
    },
    name: {
      type: String,
      required: [true, 'Please provide a name for this API key'],
      trim: true,
    },
    prefix: {
      type: String,
      required: true,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    permissions: {
      type: [String],
      default: ['read', 'write'],
      enum: ['read', 'write', 'delete', 'admin'],
    },
    status: {
      type: String,
      enum: ['active', 'revoked', 'expired'],
      default: 'active',
    },
    lastUsed: {
      type: Date,
      default: null,
    },
    usageCount: {
      type: Number,
      default: 0,
    },
    expiresAt: {
      type: Date,
      default: null,
    },
    ipWhitelist: {
      type: [String],
      default: [],
    },
    rateLimit: {
      requestsPerMinute: {
        type: Number,
        default: 60,
      },
      requestsPerHour: {
        type: Number,
        default: 1000,
      },
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
apiKeySchema.index({ status: 1 });

// Static method to generate API key
apiKeySchema.statics.generateKey = function () {
  const prefix = process.env.API_KEY_PREFIX || 'wsk_';
  const randomBytes = crypto.randomBytes(32).toString('hex');
  return `${prefix}${randomBytes}`;
};

// Static method to hash API key
apiKeySchema.statics.hashKey = function (key) {
  return crypto.createHash('sha256').update(key).digest('hex');
};

// Method to check if key is expired
apiKeySchema.methods.isExpired = function () {
  if (!this.expiresAt) return false;
  return new Date() > this.expiresAt;
};

// Method to check if IP is whitelisted
apiKeySchema.methods.isIpAllowed = function (ip) {
  if (this.ipWhitelist.length === 0) return true;
  return this.ipWhitelist.includes(ip);
};

// Method to increment usage
apiKeySchema.methods.incrementUsage = async function () {
  this.usageCount += 1;
  this.lastUsed = Date.now();
  await this.save();
};

const ApiKey = mongoose.model('ApiKey', apiKeySchema);

export default ApiKey;
