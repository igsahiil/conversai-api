import express from 'express';
import {
  getNotifications,
  markNotificationsRead,
} from '../controllers/notificationController.js';
import {
  getActiveAnnouncements,
  markAnnouncementRead,
} from '../controllers/systemAnnouncementController.js';
import { protectOrApiKey } from '../middleware/auth.js';

const router = express.Router();

router.use(protectOrApiKey);

router.get('/', getNotifications);
router.put('/read', markNotificationsRead);
router.get('/system-announcements/active', getActiveAnnouncements);
router.put('/system-announcements/:id/read', markAnnouncementRead);

export default router;
