import mongoose from 'mongoose';

const callSchema = new mongoose.Schema(
  {
    callId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      index: true,
    },
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      default: null,
      index: true,
    },
    phoneNumberId: {
      type: String,
      required: true,
      index: true,
    },
    whatsappBusinessAccountId: {
      type: String,
      default: null,
    },
    customerPhone: {
      type: String,
      required: true,
      index: true,
    },
    customerName: {
      type: String,
      default: null,
    },
    direction: {
      type: String,
      enum: ['inbound', 'outbound'],
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: [
        'queued',
        'ringing',
        'claimed',
        'pre_accepted',
        'accepted',
        'connecting',
        'active',
        'rejected',
        'ended',
        'failed',
        'missed',
        'permission_required',
      ],
      default: 'queued',
      index: true,
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    sdpOffer: {
      type: String,
      default: null,
    },
    sdpAnswer: {
      type: String,
      default: null,
    },
    permissionState: {
      type: String,
      enum: ['not_requested', 'requested', 'granted', 'denied', 'expired', 'revoked', null],
      default: null,
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    claimedAt: Date,
    acceptedAt: Date,
    endedAt: Date,
    endReason: {
      type: String,
      default: null,
    },
    errorMessage: {
      type: String,
      default: null,
    },
    meta: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

callSchema.index({ clientId: 1, status: 1, createdAt: -1 });
callSchema.index({ clientId: 1, phoneNumberId: 1, status: 1 });
callSchema.index({ conversationId: 1, createdAt: -1 });

const Call = mongoose.model('Call', callSchema);

export default Call;
