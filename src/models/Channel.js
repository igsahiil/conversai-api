import mongoose from 'mongoose';

const channelSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    channelId: {
      type: String,
      required: true,
      unique: true,
      description: 'WhatsApp Channel ID from Business App',
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    category: {
      type: String,
      enum: ['business', 'entertainment', 'news', 'shopping', 'sports', 'technology', 'other'],
      default: 'business',
    },
    profilePictureUrl: {
      type: String,
      default: null,
    },
    inviteLink: {
      type: String,
      default: null,
      description: 'WhatsApp Channel invite link',
    },
    isVerified: {
      type: Boolean,
      default: false,
    },
    followerCount: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ['active', 'inactive', 'suspended'],
      default: 'active',
    },
    // Channel settings
    settings: {
      allowComments: {
        type: Boolean,
        default: true,
      },
      allowReactions: {
        type: Boolean,
        default: true,
      },
      allowSharing: {
        type: Boolean,
        default: true,
      },
    },
    // Channel statistics
    stats: {
      totalMessages: {
        type: Number,
        default: 0,
      },
      totalViews: {
        type: Number,
        default: 0,
      },
      totalReactions: {
        type: Number,
        default: 0,
      },
      totalShares: {
        type: Number,
        default: 0,
      },
      lastUpdated: {
        type: Date,
        default: Date.now,
      },
    },
    // Channel metadata
    metadata: {
      createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
      lastModifiedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
      tags: [String],
      notes: String,
      whatsappData: {
        type: mongoose.Schema.Types.Mixed,
        description: 'Raw WhatsApp Channel data',
      },
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
channelSchema.index({ clientId: 1, channelId: 1 }, { unique: true });
channelSchema.index({ clientId: 1, status: 1 });
channelSchema.index({ clientId: 1, category: 1 });

// Methods
channelSchema.methods.updateStats = async function (messageData) {
  this.stats.totalMessages += 1;
  this.stats.totalViews += messageData.views || 0;
  this.stats.totalReactions += messageData.reactions || 0;
  this.stats.totalShares += messageData.shares || 0;
  this.stats.lastUpdated = new Date();
  await this.save();
};

channelSchema.methods.getChannelInfo = function () {
  return {
    id: this.channelId,
    name: this.name,
    description: this.description,
    category: this.category,
    profilePictureUrl: this.profilePictureUrl,
    inviteLink: this.inviteLink,
    isVerified: this.isVerified,
    followerCount: this.followerCount,
    status: this.status,
    stats: this.stats,
    createdAt: this.createdAt,
  };
};

// Static methods
channelSchema.statics.findByClient = function (clientId, options = {}) {
  const { status = 'active', category } = options;
  
  const query = { clientId };
  if (status) query.status = status;
  if (category) query.category = category;

  return this.find(query).sort({ name: 1 });
};

channelSchema.statics.getChannelStats = async function (clientId) {
  const channels = await this.find({ clientId, status: 'active' });
  
  const totalChannels = channels.length;
  const totalFollowers = channels.reduce((sum, channel) => sum + channel.followerCount, 0);
  const totalMessages = channels.reduce((sum, channel) => sum + channel.stats.totalMessages, 0);
  const totalViews = channels.reduce((sum, channel) => sum + channel.stats.totalViews, 0);

  return {
    total: totalChannels,
    totalFollowers,
    totalMessages,
    totalViews,
    averageFollowersPerChannel: totalChannels > 0 ? Math.round(totalFollowers / totalChannels) : 0,
    averageViewsPerMessage: totalMessages > 0 ? Math.round(totalViews / totalMessages) : 0,
  };
};

const Channel = mongoose.model('Channel', channelSchema);

export default Channel;
