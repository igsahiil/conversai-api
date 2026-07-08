import express from 'express';
import {
  register,
  login,
  getMe,
  getGoogleAuthUrl,
  googleCallback,
  verifyTwoFactor,
  logout,
  refreshToken,
  updatePassword,
} from '../controllers/authController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimiter.js';
import {
  registerValidator,
  loginValidator,
  validate,
} from '../middleware/validator.js';

const router = express.Router();

router.post('/register', authLimiter, registerValidator, validate, register);
router.post('/login', authLimiter, loginValidator, validate, login);
router.post('/verify-2fa', authLimiter, validate, verifyTwoFactor);
router.get('/google/url', getGoogleAuthUrl);
router.post('/google/callback', googleCallback);
router.get('/me', protectOrApiKey, getMe);
router.post('/logout', protectOrApiKey, logout);
router.post('/refresh', refreshToken);
router.put('/update-password', protectOrApiKey, updatePassword);

export default router;
