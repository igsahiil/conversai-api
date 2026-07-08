import mongoose from 'mongoose';

const groupMembershipSchema = new mongoose.Schema(
  {
    groupId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Group',
      required: true,
    },
    contactId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact',
      required: true,
    },
    addedAt: {
      type: Date,
      default: Date.now,
    },
    addedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    source: {
      type: String,
      enum: ['manual', 'dynamic', 'import', 'api'],
      default: 'manual',
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    // Metadata for tracking changes
    metadata: {
      lastModifiedAt: Date,
      lastModifiedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    },
  },
  {
    timestamps: true,
  }
);

// Compound unique index - one contact can be in a group only once
groupMembershipSchema.index({ groupId: 1, contactId: 1 }, { unique: true });

// Additional indexes for queries
groupMembershipSchema.index({ contactId: 1, isActive: 1 });
groupMembershipSchema.index({ groupId: 1, isActive: 1 });
groupMembershipSchema.index({ addedAt: -1 });

// Methods
groupMembershipSchema.methods.deactivate = async function (userId) {
  this.isActive = false;
  this.metadata = {
    lastModifiedAt: new Date(),
    lastModifiedBy: userId,
  };
  await this.save();
};

groupMembershipSchema.methods.reactivate = async function (userId) {
  this.isActive = true;
  this.metadata = {
    lastModifiedAt: new Date(),
    lastModifiedBy: userId,
  };
  await this.save();
};

// Static methods
groupMembershipSchema.statics.findActiveMemberships = function (groupId) {
  return this.find({ groupId, isActive: true }).populate('contactId');
};

groupMembershipSchema.statics.findContactGroups = function (contactId) {
  return this.find({ contactId, isActive: true })
    .populate('groupId')
    .sort({ addedAt: -1 });
};

groupMembershipSchema.statics.bulkAddToGroup = async function (groupId, contactIds, userId, source = 'manual') {
  const memberships = contactIds.map(contactId => ({
    groupId,
    contactId,
    addedBy: userId,
    source,
  }));

  try {
    const result = await this.insertMany(memberships, { ordered: false });
    return {
      success: true,
      added: result.length,
      failed: contactIds.length - result.length,
    };
  } catch (error) {
    // Handle duplicate key errors
    if (error.code === 11000) {
      const failedCount = error.writeErrors?.length || 0;
      return {
        success: true,
        added: contactIds.length - failedCount,
        failed: failedCount,
        errors: 'Some contacts were already in the group',
      };
    }
    throw error;
  }
};

groupMembershipSchema.statics.bulkRemoveFromGroup = async function (groupId, contactIds, userId) {
  const result = await this.deleteMany({
    groupId,
    contactId: { $in: contactIds },
  });

  return {
    success: true,
    removed: result.deletedCount,
  };
};

groupMembershipSchema.statics.getContactGroupStats = async function (contactId) {
  const stats = await this.aggregate([
    { $match: { contactId, isActive: true } },
    {
      $lookup: {
        from: 'groups',
        localField: 'groupId',
        foreignField: '_id',
        as: 'group',
      },
    },
    { $unwind: '$group' },
    {
      $group: {
        _id: null,
        totalGroups: { $sum: 1 },
        manualGroups: {
          $sum: { $cond: [{ $eq: ['$group.type', 'manual'] }, 1, 0] },
        },
        dynamicGroups: {
          $sum: { $cond: [{ $eq: ['$group.type', 'dynamic'] }, 1, 0] },
        },
        smartGroups: {
          $sum: { $cond: [{ $eq: ['$group.type', 'smart'] }, 1, 0] },
        },
      },
    },
  ]);

  return stats[0] || {
    totalGroups: 0,
    manualGroups: 0,
    dynamicGroups: 0,
    smartGroups: 0,
  };
};

groupMembershipSchema.statics.getGroupMembershipHistory = function (groupId, options = {}) {
  const { page = 1, limit = 50, source } = options;
  const skip = (page - 1) * limit;

  const query = { groupId };
  if (source) query.source = source;

  return this.find(query)
    .populate('contactId', 'phoneNumber name email')
    .populate('addedBy', 'name email')
    .sort({ addedAt: -1 })
    .skip(skip)
    .limit(limit);
};

const GroupMembership = mongoose.model('GroupMembership', groupMembershipSchema);

export default GroupMembership;
