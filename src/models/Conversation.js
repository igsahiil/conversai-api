import mongoose from 'mongoose';

const conversationSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    phoneNumberId: {
      type: String,
      required: true,
      // index: true,
    },
    customerPhone: {
      type: String,
      required: true,
      // index: true,
    },
    customerName: {
      type: String,
      default: null,
    },
    customerProfilePicUrl: {
      type: String,
      default: null,
    },
    contactId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact',
      default: null,
      // index: true,
    },
    lastMessageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Message',
      default: null,
    },
    lastMessageTime: {
      type: Date,
      default: Date.now,
      // index: true,
    },
    lastMessagePreview: {
      type: String,
      default: null,
    },
    unreadCount: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ['active', 'archived', 'blocked'],
      default: 'active',
      index: true,
    },
    pipelineStatus: {
      type: String,
      enum: ['open', 'pending', 'resolved', 'archived', 'blocked'],
      default: 'open',
      index: true,
    },
    priority: {
      type: String,
      enum: ['low', 'normal', 'high', 'urgent'],
      default: 'normal',
      index: true,
    },
    source: {
      type: String,
      enum: ['manual', 'whatsapp', 'campaign', 'broadcast', 'flow', 'webhook', 'api'],
      default: 'whatsapp',
      index: true,
    },
    snoozedUntil: {
      type: Date,
      default: null,
      index: true,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
    firstResponseAt: {
      type: Date,
      default: null,
    },
    lastCustomerMessageAt: {
      type: Date,
      default: null,
      index: true,
    },
    lastAgentMessageAt: {
      type: Date,
      default: null,
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    tags: [
      {
        type: String,
      },
    ],
    notes: {
      type: String,
      default: null,
    },
    metadata: {
      type: Map,
      of: String,
      default: {},
    },
    // 24-hour messaging window tracking
    chatWindowOpenedAt: {
      type: Date,
      default: null,
    },
    chatWindowExpiresAt: {
      type: Date,
      default: null,
    },
    isChatWindowOpen: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

// Compound indexes
conversationSchema.index({ clientId: 1, phoneNumberId: 1, customerPhone: 1 }, { unique: true });
conversationSchema.index({ clientId: 1, status: 1, lastMessageTime: -1 });
conversationSchema.index({ clientId: 1, assignedTo: 1 });
conversationSchema.index({ clientId: 1, pipelineStatus: 1, lastMessageTime: -1 });
conversationSchema.index({ clientId: 1, priority: 1, lastMessageTime: -1 });

// Methods
conversationSchema.methods.incrementUnread = async function () {
  this.unreadCount += 1;
  await this.save();
};

conversationSchema.methods.markAsRead = async function () {
  this.unreadCount = 0;
  await this.save();
};

conversationSchema.methods.archive = async function () {
  this.status = 'archived';
  await this.save();
};

conversationSchema.methods.unarchive = async function () {
  this.status = 'active';
  await this.save();
};

// Open 24-hour chat window when user sends a message
conversationSchema.methods.openChatWindow = async function () {
  const now = new Date();
  const wasAlreadyOpen = Boolean(
    this.isChatWindowOpen && this.chatWindowExpiresAt && now < this.chatWindowExpiresAt
  );

  // WhatsApp's customer service window is refreshed by each customer message.
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000); // 24 hours from now
  
  if (!wasAlreadyOpen || !this.chatWindowOpenedAt) {
    this.chatWindowOpenedAt = now;
  }
  this.chatWindowExpiresAt = expiresAt;
  this.isChatWindowOpen = true;
  await this.save();
  
  return {
    openedAt: this.chatWindowOpenedAt,
    expiresAt: this.chatWindowExpiresAt,
    isOpen: this.isChatWindowOpen,
    alreadyOpen: wasAlreadyOpen,
  };
};

// Check if chat window is still open
conversationSchema.methods.checkChatWindow = function () {
  if (!this.chatWindowExpiresAt) {
    return {
      isOpen: false,
      reason: 'Chat window was never opened or has been closed',
      expiresAt: null,
      remainingTime: null,
    };
  }
  
  const now = new Date();
  const isStillOpen = now < this.chatWindowExpiresAt;
  
  if (this.isChatWindowOpen !== isStillOpen) {
    this.isChatWindowOpen = isStillOpen;
  }
  
  const remainingMs = isStillOpen ? this.chatWindowExpiresAt - now : 0;
  const remainingHours = Math.floor(remainingMs / (1000 * 60 * 60));
  const remainingMinutes = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));
  
  return {
    isOpen: isStillOpen,
    reason: isStillOpen ? 'Chat window is open' : 'Chat window has expired',
    expiresAt: this.chatWindowExpiresAt,
    remainingTime: isStillOpen ? `${remainingHours}h ${remainingMinutes}m` : '0h 0m',
    remainingMs: remainingMs,
  };
};

// Close chat window manually
conversationSchema.methods.closeChatWindow = async function () {
  this.isChatWindowOpen = false;
  await this.save();
};

const Conversation = mongoose.model('Conversation', conversationSchema);

export default Conversation;
