import express from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import {
  getProfile,
  updateProfile,
  changePassword,
  deleteAccount,
  getUserStats,
  updatePreferences,
  updateSecuritySettings,
  getSecuritySummary,
  setupTotp,
  verifyTotp,
  disableTotp,
  regenerateBackupCodes,
  listSessions,
  revokeSession,
  revokeOtherSessions,
  listLoginHistory,
  uploadAvatar,
} from '../controllers/profileController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';

const router = express.Router();
const AVATAR_DIR = 'public/uploads/avatars';

if (!fs.existsSync(AVATAR_DIR)) {
  fs.mkdirSync(AVATAR_DIR, { recursive: true });
}

const avatarUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, AVATAR_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
      cb(null, `avatar-${req.user._id}-${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype?.startsWith('image/')) {
      cb(new Error('Only image files are allowed'));
      return;
    }
    cb(null, true);
  },
});

// All routes are protected
router.use(protectOrApiKey);

// Profile routes
router.get('/', validate, getProfile);
router.put('/', validate, updateProfile);
router.delete('/', validate, deleteAccount);

// Password management
router.put('/change-password', validate, changePassword);

// User statistics
router.get('/stats', validate, getUserStats);

// Preferences
router.put('/preferences', validate, updatePreferences);
router.put('/security', validate, updateSecuritySettings);
router.get('/security/summary', validate, getSecuritySummary);
router.post('/security/totp/setup', validate, setupTotp);
router.post('/security/totp/verify', validate, verifyTotp);
router.post('/security/totp/disable', validate, disableTotp);
router.post('/security/backup-codes/regenerate', validate, regenerateBackupCodes);
router.get('/security/sessions', validate, listSessions);
router.delete('/security/sessions', validate, revokeOtherSessions);
router.delete('/security/sessions/:id', validate, revokeSession);
router.get('/security/login-history', validate, listLoginHistory);

// Avatar
router.post('/avatar', avatarUpload.single('avatar'), validate, uploadAvatar);

export default router;
