import Client from '../models/Client.js';
import Notification from '../models/Notification.js';
import logger from '../utils/logger.js';

const canAccessClient = (user, client) =>
  ['admin', 'super-admin'].includes(user.role) ||
  client.userId.toString() === user._id.toString();

const getAuthorizedClient = async (req) => {
  const clientId = req.query.clientId || req.body.clientId || req.user.clientId;
  const client = await Client.findById(clientId);

  if (!client) {
    const error = new Error('Client not found');
    error.statusCode = 404;
    throw error;
  }

  if (!canAccessClient(req.user, client)) {
    const error = new Error('Not authorized to access notifications');
    error.statusCode = 403;
    throw error;
  }

  return client;
};

const handleError = (error, res, next, context) => {
  logger.error(`${context}: ${error.message}`);
  if (error.statusCode) {
    return res.status(error.statusCode).json({ success: false, message: error.message });
  }
  return next(error);
};

const getNotificationDedupeKey = (notification) => {
  const metadataKey = notification.metadata?.dedupeKey;
  if (metadataKey) return metadataKey;

  const createdAt = notification.createdAt ? new Date(notification.createdAt).getTime() : 0;
  const fiveMinuteBucket = Math.floor(createdAt / (5 * 60 * 1000));
  return [
    notification.type,
    notification.action,
    notification.title,
    notification.description,
    fiveMinuteBucket,
  ].join('|');
};

const dedupeNotifications = (notifications) => {
  const seen = new Set();
  return notifications.filter((notification) => {
    const key = getNotificationDedupeKey(notification);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export const getNotifications = async (req, res, next) => {
  try {
    const client = await getAuthorizedClient(req);
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const unreadOnly = req.query.unreadOnly === 'true';
    const query = { clientId: client._id };
    if (unreadOnly) query.readAt = null;

    const [notifications, unreadNotifications] = await Promise.all([
      Notification.find(query).sort({ createdAt: -1 }).limit(limit * 3),
      Notification.find({ clientId: client._id, readAt: null }).sort({ createdAt: -1 }).limit(300),
    ]);
    const dedupedNotifications = dedupeNotifications(notifications).slice(0, limit);
    const unreadCount = dedupeNotifications(unreadNotifications).length;

    res.status(200).json({
      success: true,
      count: dedupedNotifications.length,
      unreadCount,
      data: dedupedNotifications,
    });
  } catch (error) {
    handleError(error, res, next, 'Get notifications error');
  }
};

export const markNotificationsRead = async (req, res, next) => {
  try {
    const client = await getAuthorizedClient(req);
    const now = new Date();

    await Notification.updateMany(
      { clientId: client._id, readAt: null },
      { $set: { readAt: now } }
    );

    res.status(200).json({
      success: true,
      message: 'Notifications marked as read',
      unreadCount: 0,
    });
  } catch (error) {
    handleError(error, res, next, 'Mark notifications read error');
  }
};

export default {
  getNotifications,
  markNotificationsRead,
};
