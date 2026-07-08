import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import logger from '../utils/logger.js';
import User from '../models/User.js';
import mongoose from 'mongoose';

let io;

export const initializeSocket = (server) => {
  io = new Server(server, {
    cors: {
      origin: [
        'https://app.conversai.in',
        'https://conversai.in',
        process.env.FRONTEND_URL,
      ].filter(Boolean),
      credentials: true,
      methods: ['GET', 'POST'],
    },
    transports: ['websocket', 'polling'],
    allowEIO3: true,
    pingTimeout: 60000,
    pingInterval: 25000,
    path: '/socket.io',
  });

  // Authentication middleware
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token || socket.handshake.headers.authorization?.replace('Bearer ', '');

      if (!token) {
        return next(new Error('Authentication token required'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.id).select('-password');

      if (!user) {
        return next(new Error('User not found'));
      }

      socket.userId = user._id.toString();
      socket.userEmail = user.email;

      // Fetch clientId from Client model (Client has userId reference)
      const Client = mongoose.model('Client');
      const client = await Client.findOne({ userId: user._id });
      
      if (client) {
        socket.clientId = client._id.toString();
        logger.info(`Socket authenticated: ${socket.userEmail} (${socket.id}) - ClientId: ${socket.clientId}`);
      } else {
        socket.clientId = null;
        logger.warn(`Socket authenticated: ${socket.userEmail} (${socket.id}) - No client found for this user`);
      }

      next();
    } catch (error) {
      logger.error(`Socket authentication error: ${error.message}`);
      next(new Error('Authentication failed'));
    }
  });

  io.on('connection', (socket) => {
    logger.info(`Client connected: ${socket.userEmail} (${socket.id})`);

    // Join user's personal room
    socket.join(`user:${socket.userId}`);
    logger.info(`Socket ${socket.id} joined user room: user:${socket.userId}`);

    // Join client room if user has a clientId
    if (socket.clientId) {
      socket.join(`client:${socket.clientId}`);
      logger.info(`Socket ${socket.id} joined client room: client:${socket.clientId}`);
      
      // Log all rooms this socket is in
      logger.info(`Socket ${socket.id} is in rooms: ${Array.from(socket.rooms).join(', ')}`);
    } else {
      logger.warn(`Socket ${socket.id} has no clientId - cannot join client room`);
    }

    // Join specific conversation room
    socket.on('join:conversation', (conversationId) => {
      socket.join(`conversation:${conversationId}`);
      logger.info(`User ${socket.userEmail} joined conversation: ${conversationId}`);
      socket.emit('conversation:joined', { conversationId });
    });

    // Leave conversation room
    socket.on('leave:conversation', (conversationId) => {
      socket.leave(`conversation:${conversationId}`);
      logger.info(`User ${socket.userEmail} left conversation: ${conversationId}`);
      socket.emit('conversation:left', { conversationId });
    });

    // User is typing
    socket.on('typing:start', ({ conversationId }) => {
      socket.to(`conversation:${conversationId}`).emit('user:typing', {
        conversationId,
        userId: socket.userId,
        userEmail: socket.userEmail,
      });
    });

    // User stopped typing
    socket.on('typing:stop', ({ conversationId }) => {
      socket.to(`conversation:${conversationId}`).emit('user:stopped-typing', {
        conversationId,
        userId: socket.userId,
      });
    });

    // Mark message as read
    socket.on('message:read', ({ messageId, conversationId }) => {
      socket.to(`conversation:${conversationId}`).emit('message:read-by-user', {
        messageId,
        conversationId,
        userId: socket.userId,
        readAt: new Date(),
      });
    });

    // Handle disconnect
    socket.on('disconnect', (reason) => {
      logger.info(`Client disconnected: ${socket.userEmail} (${socket.id}) - Reason: ${reason}`);
    });

    // Handle errors
    socket.on('error', (error) => {
      logger.error(`Socket error for ${socket.userEmail}: ${error.message}`);
    });
  });

  logger.info('Socket.IO initialized successfully');
  return io;
};

export const getIO = () => {
  if (!io) {
    throw new Error('Socket.IO not initialized');
  }
  return io;
};

// Emit new message to conversation participants
export const emitNewMessage = (conversationId, message) => {
  if (!io) return;
  
  io.to(`conversation:${conversationId}`).emit('message:new', {
    conversationId,
    message,
  });

  logger.info(`Emitted new message to conversation: ${conversationId}`);
};

// Emit message status update
export const emitMessageStatus = (conversationId, messageId, status, timestamp) => {
  if (!io) return;

  io.to(`conversation:${conversationId}`).emit('message:status', {
    conversationId,
    messageId,
    status,
    timestamp,
  });

  logger.info(`Emitted message status update: ${messageId} - ${status}`);
};

// Emit conversation update to client
export const emitConversationUpdate = (clientId, conversation) => {
  if (!io) return;

  // If conversation is assigned, only notify the assigned user
  if (conversation.assignedTo && conversation.assignedTo._id) {
    const assignedUserId = conversation.assignedTo._id.toString();
    io.to(`user:${assignedUserId}`).emit('conversation:updated', {
      conversation,
    });
    logger.info(`Emitted conversation update to assigned user: ${assignedUserId}`);
  } else {
    // If unassigned, notify all client users
    io.to(`client:${clientId}`).emit('conversation:updated', {
      conversation,
    });
    logger.info(`Emitted conversation update to all client users: ${clientId}`);
  }
};

// Emit new conversation to client
export const emitNewConversation = (clientId, conversation) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit('conversation:new', {
    conversation,
  });

  logger.info(`Emitted new conversation to client: ${clientId}`);
};

// Emit unread count update
export const emitUnreadCountUpdate = (clientId, conversationId, unreadCount) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit('conversation:unread-count', {
    conversationId,
    unreadCount,
  });

  logger.info(`Emitted unread count update: ${conversationId} - ${unreadCount}`);
};

// Emit user assignment notification
export const emitConversationAssigned = (userId, conversation) => {
  if (!io) return;

  io.to(`user:${userId}`).emit('conversation:assigned', {
    conversation,
  });

  logger.info(`Emitted conversation assignment to user: ${userId}`);
};

// Emit customer typing indicator
export const emitCustomerTyping = (conversationId, isTyping) => {
  if (!io) return;

  io.to(`conversation:${conversationId}`).emit('customer:typing', {
    conversationId,
    isTyping,
    timestamp: new Date(),
  });

  logger.info(`Emitted customer typing indicator: ${conversationId} - ${isTyping}`);
};

// Emit agent typing indicator to customer (via WhatsApp)
export const emitAgentTyping = (conversationId, userId, isTyping) => {
  if (!io) return;

  io.to(`conversation:${conversationId}`).emit('agent:typing', {
    conversationId,
    userId,
    isTyping,
    timestamp: new Date(),
  });

  logger.info(`Emitted agent typing indicator: ${conversationId} - ${isTyping}`);
};

// Emit contact created event
export const emitContactCreated = (clientId, contact) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit('contact:created', {
    contact,
    timestamp: new Date(),
  });

  logger.info(`Emitted contact created: ${contact._id}`);
};

// Emit contact updated event
export const emitContactUpdated = (clientId, contact) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit('contact:updated', {
    contact,
    timestamp: new Date(),
  });

  logger.info(`Emitted contact updated: ${contact._id}`);
};

// Emit contact deleted event
export const emitContactDeleted = (clientId, contactId) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit('contact:deleted', {
    contactId,
    timestamp: new Date(),
  });

  logger.info(`Emitted contact deleted: ${contactId}`);
};

// Emit bulk contact update event
export const emitBulkContactUpdate = (clientId, count, operation) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit('contact:bulk-update', {
    count,
    operation,
    timestamp: new Date(),
  });

  logger.info(`Emitted bulk contact update: ${operation} - ${count} contacts`);
};

// Emit contact opt-in event
export const emitContactOptIn = (clientId, contactId) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit('contact:opt-in', {
    contactId,
    timestamp: new Date(),
  });

  logger.info(`Emitted contact opt-in: ${contactId}`);
};

// Emit contact opt-out event
export const emitContactOptOut = (clientId, contactId) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit('contact:opt-out', {
    contactId,
    timestamp: new Date(),
  });

  logger.info(`Emitted contact opt-out: ${contactId}`);
};

// Emit contact segment update event
export const emitContactSegmentUpdate = (clientId, contactId, segments) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit('contact:segment-update', {
    contactId,
    segments,
    timestamp: new Date(),
  });

  logger.info(`Emitted contact segment update: ${contactId}`);
};

export const emitNotificationCreated = (clientId, notification, unreadCount) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit('notification:created', {
    notification,
    unreadCount,
    timestamp: new Date(),
  });

  logger.info(`Emitted notification to client: ${clientId}`);
};

const emitCallEvent = (clientId, event, call) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit(event, {
    call,
    timestamp: new Date(),
  });

  if (call?.conversationId) {
    io.to(`conversation:${call.conversationId}`).emit(event, {
      call,
      timestamp: new Date(),
    });
  }

  logger.info(`Emitted ${event} to client: ${clientId}`);
};

export const emitCallIncoming = (clientId, call) => emitCallEvent(clientId, 'call:incoming', call);
export const emitCallQueued = (clientId, call) => emitCallEvent(clientId, 'call:queued', call);
export const emitCallClaimed = (clientId, call) => emitCallEvent(clientId, 'call:claimed', call);
export const emitCallAccepted = (clientId, call) => emitCallEvent(clientId, 'call:accepted', call);
export const emitCallRejected = (clientId, call) => emitCallEvent(clientId, 'call:rejected', call);
export const emitCallEnded = (clientId, call) => emitCallEvent(clientId, 'call:ended', call);
export const emitCallUpdated = (clientId, call) => emitCallEvent(clientId, 'call:updated', call);

export const emitCallPermissionUpdated = (clientId, permission) => {
  if (!io) return;

  io.to(`client:${clientId}`).emit('call:permission-updated', {
    permission,
    timestamp: new Date(),
  });

  logger.info(`Emitted call permission update to client: ${clientId}`);
};

// Emit incoming message to all connected client users (regardless of conversation state)
export const emitIncomingMessageToClient = (clientId, message, conversationId) => {
  if (!io) return;

  const roomName = `client:${clientId}`;
  const socketsInRoom = io.sockets.adapter.rooms.get(roomName);
  const socketCount = socketsInRoom ? socketsInRoom.size : 0;
  
  logger.info(`Emitting to room: ${roomName}, Sockets in room: ${socketCount}`);
  
  if (socketCount === 0) {
    logger.warn(`No sockets in room ${roomName} - message will not be received by anyone`);
  }

  io.to(roomName).emit('message:incoming', {
    message,
    conversationId,
    timestamp: new Date(),
  });

  logger.info(`Emitted incoming message to all client users: ${clientId}`);
};

// Emit incoming message to a specific assigned user
export const emitIncomingMessageToUser = (userId, message, conversationId) => {
  if (!io) return;

  io.to(`user:${userId}`).emit('message:incoming', {
    message,
    conversationId,
    timestamp: new Date(),
  });

  logger.info(`Emitted incoming message to assigned user: ${userId}`);
};

export default {
  initializeSocket,
  getIO,
  emitNewMessage,
  emitMessageStatus,
  emitConversationUpdate,
  emitNewConversation,
  emitUnreadCountUpdate,
  emitConversationAssigned,
  emitCustomerTyping,
  emitAgentTyping,
  emitContactCreated,
  emitContactUpdated,
  emitContactDeleted,
  emitBulkContactUpdate,
  emitContactOptIn,
  emitContactOptOut,
  emitContactSegmentUpdate,
  emitNotificationCreated,
  emitCallIncoming,
  emitCallQueued,
  emitCallClaimed,
  emitCallAccepted,
  emitCallRejected,
  emitCallEnded,
  emitCallUpdated,
  emitCallPermissionUpdated,
  emitIncomingMessageToClient,
  emitIncomingMessageToUser,
};
