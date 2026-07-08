import Notification from '../models/Notification.js';
import logger from '../utils/logger.js';
import { emitNotificationCreated } from './socketService.js';

export const createNotification = async ({
  clientId,
  userId = null,
  type = 'system',
  action = 'info',
  title,
  description = '',
  link = '/admin/dashboard',
  metadata = {},
  dedupeKey = null,
}) => {
  if (!clientId || !title) return null;

  try {
    const normalizedMetadata = {
      ...metadata,
      ...(dedupeKey ? { dedupeKey } : {}),
    };

    if (dedupeKey) {
      const existing = await Notification.findOne({
        clientId,
        'metadata.dedupeKey': dedupeKey,
      });
      if (existing) return existing;
    }

    const notification = await Notification.create({
      clientId,
      userId,
      type,
      action,
      title,
      description,
      link,
      metadata: normalizedMetadata,
    });

    const unreadCount = await Notification.countDocuments({
      clientId,
      readAt: null,
    });

    emitNotificationCreated(clientId.toString(), notification, unreadCount);
    return notification;
  } catch (error) {
    logger.error(`Create notification error: ${error.message}`);
    return null;
  }
};

export const getUnreadNotificationCount = (clientId) =>
  Notification.countDocuments({ clientId, readAt: null });

export default {
  createNotification,
  getUnreadNotificationCount,
};
