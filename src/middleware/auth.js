import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import Client from '../models/Client.js';
import ApiKey from '../models/ApiKey.js';
import logger from '../utils/logger.js';

// Protect routes - JWT authentication
export const protect = async (req, res, next) => {
  let token;

  // Check for token in headers or query parameters
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  } else if (req.query.token) {
    token = req.query.token;
  }

  // Check if token exists
  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized to access this route',
    });
  }

  try {
    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Get user from token
    req.user = await User.findById(decoded.id).select('-password');

    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'User not found',
      });
    }

    // Check if user is active
    if (req.user.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'Account is suspended or inactive',
      });
    }

    next();
  } catch (error) {
    logger.error(`Auth middleware error: ${error.message}`);
    return res.status(401).json({
      success: false,
      message: 'Not authorized to access this route',
    });
  }
};

// Combined middleware - accepts JWT or API Key
export const protectOrApiKey = async (req, res, next) => {
  const token = req.headers.authorization?.startsWith('Bearer')
    ? req.headers.authorization.split(' ')[1]
    : (req.query.token || null);
  const apiKey = req.headers['x-api-key'];

  // Must have at least one auth method
  if (!token && !apiKey) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required. Provide JWT Bearer token or API key',
    });
  }

  // Try JWT first
  if (token) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      req.user = await User.findById(decoded.id).select('-password');

      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'User not found',
        });
      }

      if (req.user.status !== 'active') {
        return res.status(403).json({
          success: false,
          message: 'Account is suspended or inactive',
        });
      }

      return next();
    } catch (jwtError) {
      // JWT failed, don't return yet - try API key if provided
      logger.debug(`JWT auth failed: ${jwtError.message}`);
    }
  }

  // Try API Key
  if (apiKey) {
    try {
      const hashedKey = ApiKey.hashKey(apiKey);
      const keyDoc = await ApiKey.findOne({ key: hashedKey, status: 'active' })
        .select('+key')
        .populate('clientId');

      if (!keyDoc) {
        return res.status(401).json({
          success: false,
          message: 'Invalid or revoked API key',
        });
      }

      if (keyDoc.isExpired()) {
        return res.status(401).json({
          success: false,
          message: 'API key has expired',
        });
      }

      const clientIp = req.ip || req.connection.remoteAddress;
      if (!keyDoc.isIpAllowed(clientIp)) {
        return res.status(403).json({
          success: false,
          message: 'IP address not whitelisted',
        });
      }

      await keyDoc.incrementUsage();

      // Get user from client
      const client = keyDoc.clientId;
      req.user = await User.findById(client.userId).select('-password');
      req.client = client;
      req.apiKey = keyDoc;

      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'User not found for this API key',
        });
      }

      return next();
    } catch (apiKeyError) {
      logger.error(`API key auth error: ${apiKeyError.message}`);
    }
  }

  // Both failed
  return res.status(401).json({
    success: false,
    message: 'Authentication failed. Invalid token or API key',
  });
};

// API Key authentication
export const apiKeyAuth = async (req, res, next) => {
  const apiKey = req.headers['x-api-key'];

  if (!apiKey) {
    return res.status(401).json({
      success: false,
      message: 'API key is required',
    });
  }

  try {
    // Hash the provided API key
    const hashedKey = ApiKey.hashKey(apiKey);

    // Find API key in database
    const keyDoc = await ApiKey.findOne({ key: hashedKey, status: 'active' })
      .select('+key')
      .populate('clientId');

    if (!keyDoc) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or revoked API key',
      });
    }

    // Check if key is expired
    if (keyDoc.isExpired()) {
      return res.status(401).json({
        success: false,
        message: 'API key has expired',
      });
    }

    // Check IP whitelist
    const clientIp = req.ip || req.connection.remoteAddress;
    if (!keyDoc.isIpAllowed(clientIp)) {
      return res.status(403).json({
        success: false,
        message: 'IP address not whitelisted',
      });
    }

    // Increment usage count
    await keyDoc.incrementUsage();

    // Attach client to request
    req.client = keyDoc.clientId;
    req.apiKey = keyDoc;

    next();
  } catch (error) {
    logger.error(`API key auth error: ${error.message}`);
    return res.status(401).json({
      success: false,
      message: 'Invalid API key',
    });
  }
};

// Authorize specific roles
export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized',
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `User role '${req.user.role}' is not authorized to access this route`,
      });
    }

    next();
  };
};

// Check if user owns the client
export const checkClientOwnership = async (req, res, next) => {
  try {
    const clientId = req.params.clientId || req.body.clientId;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'Client ID is required',
      });
    }

    const client = await Client.findById(clientId);

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Admin can access all clients
    if (req.user.role === 'admin') {
      req.client = client;
      return next();
    }

    // Check if user owns this client
    if (client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this client',
      });
    }

    req.client = client;
    next();
  } catch (error) {
    logger.error(`Client ownership check error: ${error.message}`);
    return res.status(500).json({
      success: false,
      message: 'Server error',
    });
  }
};

export default { protect, apiKeyAuth, authorize, checkClientOwnership };
