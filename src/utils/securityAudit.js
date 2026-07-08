import crypto from 'crypto';
import LoginEvent from '../models/LoginEvent.js';
import UserSession from '../models/UserSession.js';

export const hashToken = (value = '') =>
  crypto.createHash('sha256').update(String(value)).digest('hex');

export const getRequestIp = (req) =>
  req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
  req.ip ||
  req.connection?.remoteAddress ||
  '';

export const getDeviceLabel = (userAgent = '') => {
  if (!userAgent) return 'Unknown device';
  const browser = userAgent.includes('Edg/')
    ? 'Edge'
    : userAgent.includes('Chrome/')
      ? 'Chrome'
      : userAgent.includes('Firefox/')
        ? 'Firefox'
        : userAgent.includes('Safari/')
          ? 'Safari'
          : 'Browser';
  const os = userAgent.includes('Windows')
    ? 'Windows'
    : userAgent.includes('Mac OS')
      ? 'macOS'
      : userAgent.includes('Android')
        ? 'Android'
        : userAgent.includes('iPhone') || userAgent.includes('iPad')
          ? 'iOS'
          : 'Device';
  return `${browser} on ${os}`;
};

export const writeLoginEvent = async ({
  req,
  userId = null,
  identifier = '',
  provider = 'password',
  status,
  reason = '',
}) =>
  LoginEvent.create({
    userId,
    identifier,
    provider,
    status,
    reason,
    ipAddress: getRequestIp(req),
    userAgent: req.headers['user-agent'] || '',
  });

export const createUserSession = async ({ req, userId, refreshToken, provider }) =>
  UserSession.create({
    userId,
    refreshTokenHash: hashToken(refreshToken),
    ipAddress: getRequestIp(req),
    userAgent: req.headers['user-agent'] || '',
    deviceLabel: getDeviceLabel(req.headers['user-agent'] || ''),
    provider,
    lastActiveAt: new Date(),
  });
