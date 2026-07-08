import mongoose from 'mongoose';

const groupSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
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
    color: {
      type: String,
      default: '#3B82F6',
      match: /^#[0-9A-F]{6}$/i,
    },
    icon: {
      type: String,
      default: 'users',
      enum: [
        'users', 'star', 'heart', 'briefcase', 'home', 'tag', 'flag', 
        'bell', 'bookmark', 'check', 'x', 'alert', 'info', 'settings',
        'shopping', 'gift', 'trending', 'zap', 'coffee', 'car', 'plane'
      ],
    },
    type: {
      type: String,
      enum: ['manual', 'dynamic', 'smart'],
      default: 'manual',
    },
    // For dynamic groups - criteria to automatically include contacts
    criteria: {
      tags: [String],
      segments: [String],
      lifecycleStage: [String],
      marketingOptInStatus: [String],
      minEngagementScore: Number,
      maxEngagementScore: Number,
      minTotalMessages: Number,
      maxTotalMessages: Number,
      dateRange: {
        field: String, // 'createdAt', 'lastMessageAt', 'lastPurchaseDate'
        from: Date,
        to: Date,
      },
      customFields: [{
        key: String,
        operator: String, // 'equals', 'contains', 'startsWith', 'endsWith', 'gt', 'lt', 'gte', 'lte'
        value: mongoose.Schema.Types.Mixed,
      }],
    },
    // Group membership
    contactCount: {
      type: Number,
      default: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    // Group permissions
    permissions: {
      canAddContacts: {
        type: Boolean,
        default: true,
      },
      canRemoveContacts: {
        type: Boolean,
        default: true,
      },
      canEditGroup: {
        type: Boolean,
        default: true,
      },
    },
    // Group statistics
    stats: {
      totalMessages: {
        type: Number,
        default: 0,
      },
      averageEngagementScore: {
        type: Number,
        default: 0,
      },
      optedInCount: {
        type: Number,
        default: 0,
      },
      vipCount: {
        type: Number,
        default: 0,
      },
      lastUpdated: {
        type: Date,
        default: Date.now,
      },
    },
    // Group settings
    settings: {
      autoUpdate: {
        type: Boolean,
        default: false,
      },
      updateFrequency: {
        type: String,
        enum: ['hourly', 'daily', 'weekly'],
        default: 'daily',
      },
      lastAutoUpdate: Date,
    },
    // Group metadata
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
    },
  },
  {
    timestamps: true,
  }
);

// Compound unique index - unique group name per client
groupSchema.index({ clientId: 1, name: 1 }, { unique: true });

// Index for searching
groupSchema.index({ clientId: 1, isActive: 1 });
groupSchema.index({ clientId: 1, type: 1 });

// Methods
groupSchema.methods.addContact = async function (contactId) {
  const GroupMembership = mongoose.model('GroupMembership');
  
  // Check if contact is already in group
  const existingMembership = await GroupMembership.findOne({
    groupId: this._id,
    contactId: contactId,
  });

  if (!existingMembership) {
    await GroupMembership.create({
      groupId: this._id,
      contactId: contactId,
      addedAt: new Date(),
    });
    
    // Update contact count
    this.contactCount += 1;
    await this.save();
    
    return true;
  }
  
  return false;
};

groupSchema.methods.removeContact = async function (contactId) {
  const GroupMembership = mongoose.model('GroupMembership');
  
  const result = await GroupMembership.deleteOne({
    groupId: this._id,
    contactId: contactId,
  });

  if (result.deletedCount > 0) {
    // Update contact count
    this.contactCount = Math.max(0, this.contactCount - 1);
    await this.save();
    
    return true;
  }
  
  return false;
};

groupSchema.methods.getContacts = async function (options = {}) {
  const GroupMembership = mongoose.model('GroupMembership');
  const Contact = mongoose.model('Contact');
  
  const { page = 1, limit = 50, search, status, phoneNumberId } = options;
  const skip = (page - 1) * limit;

  const membershipQuery = { groupId: this._id, isActive: true };
  const allMemberships = await GroupMembership.find(membershipQuery).sort({ addedAt: -1 });
  const contactIds = allMemberships.map(m => m.contactId);

  // Build contact query
  const contactQuery = { _id: { $in: contactIds } };
  
  if (search) {
    contactQuery.$or = [
      { phoneNumber: { $regex: search, $options: 'i' } },
      { name: { $regex: search, $options: 'i' } },
      { email: { $regex: search, $options: 'i' } },
    ];
  }

  if (status) {
    contactQuery.status = status;
  }

  if (phoneNumberId) {
    contactQuery.phoneNumberId = phoneNumberId;
  }

  const total = await Contact.countDocuments(contactQuery);
  const contacts = await Contact.find(contactQuery)
    .sort({ lastMessageAt: -1 })
    .skip(skip)
    .limit(limit);

  // Add membership info to contacts and decrypt data
  const contactsWithMembership = contacts.map(contact => {
    const membership = allMemberships.find(m => m.contactId.toString() === contact._id.toString());
    
    // Get decrypted contact data
    const decryptedContact = contact.getDecryptedData ? contact.getDecryptedData() : contact.toObject();
    
    return {
      ...decryptedContact,
      membership: {
        addedAt: membership.addedAt,
        addedBy: membership.addedBy,
      },
    };
  });

  return {
    contacts: contactsWithMembership,
    total,
    page: parseInt(page),
    limit: parseInt(limit),
    pages: Math.ceil(total / limit),
  };
};

groupSchema.methods.hasContact = async function (contactId) {
  const GroupMembership = mongoose.model('GroupMembership');
  
  const membership = await GroupMembership.findOne({
    groupId: this._id,
    contactId: contactId,
  });

  return !!membership;
};

groupSchema.methods.updateStats = async function () {
  const GroupMembership = mongoose.model('GroupMembership');
  const Contact = mongoose.model('Contact');
  
  // Get all contact IDs in this group
  const memberships = await GroupMembership.find({ groupId: this._id });
  const contactIds = memberships.map(m => m.contactId);

  if (contactIds.length === 0) {
    this.stats = {
      totalMessages: 0,
      averageEngagementScore: 0,
      optedInCount: 0,
      vipCount: 0,
      lastUpdated: new Date(),
    };
    await this.save();
    return;
  }

  // Calculate stats
  const [
    totalMessagesResult,
    engagementScoreResult,
    optedInResult,
    vipResult,
  ] = await Promise.all([
    Contact.aggregate([
      { $match: { _id: { $in: contactIds } } },
      { $group: { _id: null, total: { $sum: '$totalMessages' } } },
    ]),
    Contact.aggregate([
      { $match: { _id: { $in: contactIds } } },
      { $group: { _id: null, avg: { $avg: '$engagementScore' } } },
    ]),
    Contact.countDocuments({
      _id: { $in: contactIds },
      'marketingOptIn.status': 'opted_in',
    }),
    Contact.countDocuments({
      _id: { $in: contactIds },
      isVIP: true,
    }),
  ]);

  this.stats = {
    totalMessages: totalMessagesResult[0]?.total || 0,
    averageEngagementScore: engagementScoreResult[0]?.avg || 0,
    optedInCount: optedInResult,
    vipCount: vipResult,
    lastUpdated: new Date(),
  };

  await this.save();
};

groupSchema.methods.applyDynamicCriteria = async function () {
  if (this.type !== 'dynamic') return;

  const Contact = mongoose.model('Contact');
  const GroupMembership = mongoose.model('GroupMembership');

  // Build query based on criteria
  const query = { clientId: this.clientId };

  if (this.criteria.tags && this.criteria.tags.length > 0) {
    query.tags = { $in: this.criteria.tags };
  }

  if (this.criteria.segments && this.criteria.segments.length > 0) {
    query.segments = { $in: this.criteria.segments };
  }

  if (this.criteria.lifecycleStage && this.criteria.lifecycleStage.length > 0) {
    query.lifecycleStage = { $in: this.criteria.lifecycleStage };
  }

  if (this.criteria.marketingOptInStatus && this.criteria.marketingOptInStatus.length > 0) {
    query['marketingOptIn.status'] = { $in: this.criteria.marketingOptInStatus };
  }

  if (this.criteria.minEngagementScore !== undefined) {
    query.engagementScore = { $gte: this.criteria.minEngagementScore };
  }

  if (this.criteria.maxEngagementScore !== undefined) {
    query.engagementScore = { ...query.engagementScore, $lte: this.criteria.maxEngagementScore };
  }

  if (this.criteria.minTotalMessages !== undefined) {
    query.totalMessages = { $gte: this.criteria.minTotalMessages };
  }

  if (this.criteria.maxTotalMessages !== undefined) {
    query.totalMessages = { ...query.totalMessages, $lte: this.criteria.maxTotalMessages };
  }

  if (this.criteria.dateRange) {
    const dateQuery = {};
    if (this.criteria.dateRange.from) {
      dateQuery.$gte = this.criteria.dateRange.from;
    }
    if (this.criteria.dateRange.to) {
      dateQuery.$lte = this.criteria.dateRange.to;
    }
    if (Object.keys(dateQuery).length > 0) {
      query[this.criteria.dateRange.field] = dateQuery;
    }
  }

  if (this.criteria.customFields && this.criteria.customFields.length > 0) {
    this.criteria.customFields.forEach(field => {
      const customFieldQuery = {};
      switch (field.operator) {
        case 'equals':
          customFieldQuery[`customFields.${field.key}`] = field.value;
          break;
        case 'contains':
          customFieldQuery[`customFields.${field.key}`] = { $regex: field.value, $options: 'i' };
          break;
        case 'startsWith':
          customFieldQuery[`customFields.${field.key}`] = { $regex: `^${field.value}`, $options: 'i' };
          break;
        case 'endsWith':
          customFieldQuery[`customFields.${field.key}`] = { $regex: `${field.value}$`, $options: 'i' };
          break;
        case 'gt':
          customFieldQuery[`customFields.${field.key}`] = { $gt: field.value };
          break;
        case 'lt':
          customFieldQuery[`customFields.${field.key}`] = { $lt: field.value };
          break;
        case 'gte':
          customFieldQuery[`customFields.${field.key}`] = { $gte: field.value };
          break;
        case 'lte':
          customFieldQuery[`customFields.${field.key}`] = { $lte: field.value };
          break;
      }
      query.$and = query.$and || [];
      query.$and.push(customFieldQuery);
    });
  }

  // Get contacts matching criteria
  const matchingContacts = await Contact.find(query).select('_id');
  const matchingContactIds = matchingContacts.map(c => c._id);

  // Get current group members
  const currentMemberships = await GroupMembership.find({ groupId: this._id });
  const currentContactIds = currentMemberships.map(m => m.contactId);

  // Add new contacts
  const toAdd = matchingContactIds.filter(id => !currentContactIds.includes(id));
  for (const contactId of toAdd) {
    await this.addContact(contactId);
  }

  // Remove contacts that no longer match criteria
  const toRemove = currentContactIds.filter(id => !matchingContactIds.includes(id));
  for (const contactId of toRemove) {
    await this.removeContact(contactId);
  }

  // Update last auto update
  this.settings.lastAutoUpdate = new Date();
  await this.save();
};

// Static methods
groupSchema.statics.findByClient = function (clientId, options = {}) {
  const { type, isActive = true } = options;
  
  const query = { clientId };
  if (type) query.type = type;
  if (isActive !== undefined) query.isActive = isActive;

  return this.find(query).sort({ name: 1 });
};

groupSchema.statics.getGroupStats = async function (clientId) {
  const groups = await this.find({ clientId, isActive: true });
  
  const totalGroups = groups.length;
  const manualGroups = groups.filter(g => g.type === 'manual').length;
  const dynamicGroups = groups.filter(g => g.type === 'dynamic').length;
  const smartGroups = groups.filter(g => g.type === 'smart').length;
  
  const totalContactsInGroups = groups.reduce((sum, group) => sum + group.contactCount, 0);
  const averageGroupSize = totalGroups > 0 ? Math.round(totalContactsInGroups / totalGroups) : 0;

  return {
    total: totalGroups,
    byType: {
      manual: manualGroups,
      dynamic: dynamicGroups,
      smart: smartGroups,
    },
    totalContactsInGroups,
    averageGroupSize,
  };
};

const Group = mongoose.model('Group', groupSchema);

export default Group;
