import mongoose from 'mongoose';

const waGroupParticipantSchema = new mongoose.Schema(
  {
    waId: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      trim: true,
    },
    isAdmin: {
      type: Boolean,
      default: false,
    },
    isSuperAdmin: {
      type: Boolean,
      default: false,
    },
    joinedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const waGroupSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    phoneNumberId: {
      type: String,
      required: true,
    },
    waGroupId: {
      type: String,
      required: true,
      unique: true,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 512,
    },
    iconUrl: {
      type: String,
      default: null,
    },
    participants: [waGroupParticipantSchema],
    participantCount: {
      type: Number,
      default: 0,
    },
    creationTime: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ['active', 'left', 'deleted'],
      default: 'active',
    },
    lastMessageAt: {
      type: Date,
      default: null,
    },
    metadata: {
      createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
      lastSyncedAt: {
        type: Date,
        default: null,
      },
    },
  },
  {
    timestamps: true,
  }
);

waGroupSchema.index({ clientId: 1, status: 1 });
waGroupSchema.index({ clientId: 1, phoneNumberId: 1 });

const WaGroup = mongoose.model('WaGroup', waGroupSchema);

export default WaGroup;
