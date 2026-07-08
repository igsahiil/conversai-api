import mongoose from 'mongoose';

const flowSessionSchema = new mongoose.Schema(
  {
    flowId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'VisualBotFlow',
      required: true,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    contactId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact',
      required: true,
    },
    phoneNumber: {
      type: String,
      required: true,
    },
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
    },
    // Session state
    status: {
      type: String,
      enum: ['active', 'completed', 'abandoned', 'failed', 'paused'],
      default: 'active',
    },
    currentNode: {
      nodeId: String,
      nodeType: String,
      enteredAt: Date,
    },
    // Session data
    sessionData: {
      type: Map,
      of: mongoose.Schema.Types.Mixed,
      default: {},
    },
    // Execution history
    executionPath: [{
      nodeId: String,
      nodeType: String,
      userInput: mongoose.Schema.Types.Mixed,
      botResponse: mongoose.Schema.Types.Mixed,
      timestamp: {
        type: Date,
        default: Date.now,
      },
      duration: Number, // milliseconds
    }],
    // Timing
    startedAt: {
      type: Date,
      default: Date.now,
    },
    lastActivityAt: {
      type: Date,
      default: Date.now,
    },
    completedAt: Date,
    expiresAt: {
      type: Date,
    },
    // Error tracking
    errors: [{
      nodeId: String,
      errorType: String,
      errorMessage: String,
      timestamp: {
        type: Date,
        default: Date.now,
      },
      stack: String,
    }],
    // Metadata
    metadata: {
      flowVersion: Number,
      userAgent: String,
      ipAddress: String,
      customData: mongoose.Schema.Types.Mixed,
    },
  },
  {
    timestamps: true,
    suppressReservedKeysWarning: true,
  }
);

// Indexes
flowSessionSchema.index({ phoneNumber: 1, status: 1 });
flowSessionSchema.index({ flowId: 1, status: 1 });
flowSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
flowSessionSchema.index({ lastActivityAt: 1 });

// Methods
flowSessionSchema.methods.updateActivity = async function () {
  this.lastActivityAt = new Date();
  await this.save();
};

flowSessionSchema.methods.setVariable = async function (key, value) {
  this.sessionData.set(key, value);
  await this.save();
};

flowSessionSchema.methods.getVariable = function (key) {
  return this.sessionData.get(key);
};

flowSessionSchema.methods.moveToNode = async function (nodeId, nodeType) {
  this.currentNode = {
    nodeId,
    nodeType,
    enteredAt: new Date(),
  };
  this.lastActivityAt = new Date();
  await this.save();
};

flowSessionSchema.methods.addToPath = async function (nodeId, nodeType, userInput, botResponse, duration) {
  this.executionPath.push({
    nodeId,
    nodeType,
    userInput,
    botResponse,
    timestamp: new Date(),
    duration,
  });
  await this.save();
};

flowSessionSchema.methods.complete = async function () {
  this.status = 'completed';
  this.completedAt = new Date();
  await this.save();
};

flowSessionSchema.methods.abandon = async function () {
  this.status = 'abandoned';
  this.completedAt = new Date();
  await this.save();
};

const FlowSession = mongoose.model('FlowSession', flowSessionSchema);

export default FlowSession;
