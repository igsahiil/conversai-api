import mongoose from 'mongoose';

const teamMemberSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    email: {
      type: String,
      // required: [true, 'Please provide an email'],
      lowercase: true,
      trim: true,
    },
    name: {
      type: String,
      trim: true,
    },
    role: {
      type: String,
      enum: ['admin', 'agent', 'viewer'],
      default: 'agent',
    },
    permissions: {
      canSendMessages: {
        type: Boolean,
        default: true,
      },
      canViewContacts: {
        type: Boolean,
        default: true,
      },
      canManageTemplates: {
        type: Boolean,
        default: false,
      },
      canViewAnalytics: {
        type: Boolean,
        default: true,
      },
      canManageTeam: {
        type: Boolean,
        default: false,
      },
      canManageSettings: {
        type: Boolean,
        default: false,
      },
    },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'rejected', 'removed'],
      default: 'pending',
    },
    invitedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    invitedAt: {
      type: Date,
      default: Date.now,
    },
    acceptedAt: {
      type: Date,
      default: null,
    },
    invitationToken: {
      type: String,
      unique: true,
      sparse: true,
    },
    mobileNumber: {
      type: String,
      trim: true,
    },
    invitationExpires: {
      type: Date,
      default: () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
    },
  },
  {
    timestamps: true,
  }
);

// Compound indexes
teamMemberSchema.index({ clientId: 1, email: 1 }, { unique: true });
teamMemberSchema.index({ clientId: 1, userId: 1 });

// Set default permissions based on role
teamMemberSchema.pre('save', function () {
  if (this.isModified('role')) {
    switch (this.role) {
      case 'admin':
        this.permissions = {
          canSendMessages: true,
          canViewContacts: true,
          canManageTemplates: true,
          canViewAnalytics: true,
          canManageTeam: true,
          canManageSettings: true,
        };
        break;
      case 'agent':
        this.permissions = {
          canSendMessages: true,
          canViewContacts: true,
          canManageTemplates: false,
          canViewAnalytics: true,
          canManageTeam: false,
          canManageSettings: false,
        };
        break;
      case 'viewer':
        this.permissions = {
          canSendMessages: false,
          canViewContacts: true,
          canManageTemplates: false,
          canViewAnalytics: true,
          canManageTeam: false,
          canManageSettings: false,
        };
        break;
    }
  }
});

// Method to check if invitation is expired
teamMemberSchema.methods.isInvitationExpired = function () {
  return this.invitationExpires < new Date();
};

// Method to accept invitation
teamMemberSchema.methods.acceptInvitation = async function (userId) {
  this.userId = userId;
  this.status = 'accepted';
  this.acceptedAt = new Date();
  await this.save();
};

const TeamMember = mongoose.model('TeamMember', teamMemberSchema);

export default TeamMember;
