import ApiKey from '../models/ApiKey.js';
import Client from '../models/Client.js';
import logger from '../utils/logger.js';

export const createApiKey = async (req, res) => {
  try {
    const { name, permissions, expiresAt, ipWhitelist, rateLimit } = req.body;
    const userId = req.user._id;

    const client = await Client.findOne({ userId });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found for this user',
      });
    }

    const rawKey = ApiKey.generateKey();
    const hashedKey = ApiKey.hashKey(rawKey);

    const prefix = rawKey.substring(0, rawKey.indexOf('_') + 5);

    const apiKey = await ApiKey.create({
      key: hashedKey,
      name,
      prefix,
      clientId: client._id,
      permissions: permissions || ['read', 'write'],
      expiresAt: expiresAt || null,
      ipWhitelist: ipWhitelist || [],
      rateLimit: rateLimit || {
        requestsPerMinute: 60,
        requestsPerHour: 1000,
      },
    });

    logger.info(`API key created for client: ${client._id}`);

    res.status(201).json({
      success: true,
      message: 'API key created successfully',
      data: {
        id: apiKey._id,
        name: apiKey.name,
        key: rawKey,
        prefix: apiKey.prefix,
        permissions: apiKey.permissions,
        status: apiKey.status,
        expiresAt: apiKey.expiresAt,
        ipWhitelist: apiKey.ipWhitelist,
        rateLimit: apiKey.rateLimit,
        createdAt: apiKey.createdAt,
      },
      warning: 'Please save this API key securely. You will not be able to see it again.',
    });
  } catch (error) {
    logger.error(`Create API key error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Failed to create API key',
      error: error.message,
    });
  }
};

export const getApiKeys = async (req, res) => {
  try {
    const userId = req.user._id;

    const client = await Client.findOne({ userId });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found for this user',
      });
    }

    const apiKeys = await ApiKey.find({ clientId: client._id }).sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: apiKeys.length,
      data: apiKeys.map((key) => ({
        id: key._id,
        name: key.name,
        prefix: key.prefix,
        permissions: key.permissions,
        status: key.status,
        lastUsed: key.lastUsed,
        usageCount: key.usageCount,
        expiresAt: key.expiresAt,
        ipWhitelist: key.ipWhitelist,
        rateLimit: key.rateLimit,
        createdAt: key.createdAt,
        updatedAt: key.updatedAt,
      })),
    });
  } catch (error) {
    logger.error(`Get API keys error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve API keys',
      error: error.message,
    });
  }
};

export const getApiKeyById = async (req, res) => {
  try {
    const { keyId } = req.params;
    const userId = req.user._id;

    const client = await Client.findOne({ userId });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found for this user',
      });
    }

    const apiKey = await ApiKey.findOne({ _id: keyId, clientId: client._id });

    if (!apiKey) {
      return res.status(404).json({
        success: false,
        message: 'API key not found',
      });
    }

    res.status(200).json({
      success: true,
      data: {
        id: apiKey._id,
        name: apiKey.name,
        prefix: apiKey.prefix,
        permissions: apiKey.permissions,
        status: apiKey.status,
        lastUsed: apiKey.lastUsed,
        usageCount: apiKey.usageCount,
        expiresAt: apiKey.expiresAt,
        ipWhitelist: apiKey.ipWhitelist,
        rateLimit: apiKey.rateLimit,
        createdAt: apiKey.createdAt,
        updatedAt: apiKey.updatedAt,
      },
    });
  } catch (error) {
    logger.error(`Get API key error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve API key',
      error: error.message,
    });
  }
};

export const updateApiKey = async (req, res) => {
  try {
    const { keyId } = req.params;
    const { name, permissions, expiresAt, ipWhitelist, rateLimit } = req.body;
    const userId = req.user._id;

    const client = await Client.findOne({ userId });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found for this user',
      });
    }

    const apiKey = await ApiKey.findOne({ _id: keyId, clientId: client._id });

    if (!apiKey) {
      return res.status(404).json({
        success: false,
        message: 'API key not found',
      });
    }

    if (name) apiKey.name = name;
    if (permissions) apiKey.permissions = permissions;
    if (expiresAt !== undefined) apiKey.expiresAt = expiresAt;
    if (ipWhitelist !== undefined) apiKey.ipWhitelist = ipWhitelist;
    if (rateLimit) apiKey.rateLimit = { ...apiKey.rateLimit, ...rateLimit };

    await apiKey.save();

    logger.info(`API key updated: ${apiKey._id}`);

    res.status(200).json({
      success: true,
      message: 'API key updated successfully',
      data: {
        id: apiKey._id,
        name: apiKey.name,
        prefix: apiKey.prefix,
        permissions: apiKey.permissions,
        status: apiKey.status,
        expiresAt: apiKey.expiresAt,
        ipWhitelist: apiKey.ipWhitelist,
        rateLimit: apiKey.rateLimit,
        updatedAt: apiKey.updatedAt,
      },
    });
  } catch (error) {
    logger.error(`Update API key error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Failed to update API key',
      error: error.message,
    });
  }
};

export const revokeApiKey = async (req, res) => {
  try {
    const { keyId } = req.params;
    const userId = req.user._id;

    const client = await Client.findOne({ userId });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found for this user',
      });
    }

    const apiKey = await ApiKey.findOne({ _id: keyId, clientId: client._id });

    if (!apiKey) {
      return res.status(404).json({
        success: false,
        message: 'API key not found',
      });
    }

    apiKey.status = 'revoked';
    await apiKey.save();

    logger.info(`API key revoked: ${apiKey._id}`);

    res.status(200).json({
      success: true,
      message: 'API key revoked successfully',
      data: {
        id: apiKey._id,
        name: apiKey.name,
        status: apiKey.status,
      },
    });
  } catch (error) {
    logger.error(`Revoke API key error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Failed to revoke API key',
      error: error.message,
    });
  }
};

export const deleteApiKey = async (req, res) => {
  try {
    const { keyId } = req.params;
    const userId = req.user._id;

    const client = await Client.findOne({ userId });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found for this user',
      });
    }

    const apiKey = await ApiKey.findOneAndDelete({ _id: keyId, clientId: client._id });

    if (!apiKey) {
      return res.status(404).json({
        success: false,
        message: 'API key not found',
      });
    }

    logger.info(`API key deleted: ${keyId}`);

    res.status(200).json({
      success: true,
      message: 'API key deleted successfully',
    });
  } catch (error) {
    logger.error(`Delete API key error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Failed to delete API key',
      error: error.message,
    });
  }
};

export const regenerateApiKey = async (req, res) => {
  try {
    const { keyId } = req.params;
    const userId = req.user._id;

    const client = await Client.findOne({ userId });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found for this user',
      });
    }

    const apiKey = await ApiKey.findOne({ _id: keyId, clientId: client._id }).select('+key');

    if (!apiKey) {
      return res.status(404).json({
        success: false,
        message: 'API key not found',
      });
    }

    const rawKey = ApiKey.generateKey();
    const hashedKey = ApiKey.hashKey(rawKey);
    const prefix = rawKey.substring(0, rawKey.indexOf('_') + 5);

    apiKey.key = hashedKey;
    apiKey.prefix = prefix;
    apiKey.status = 'active';
    apiKey.usageCount = 0;
    apiKey.lastUsed = null;

    await apiKey.save();

    logger.info(`API key regenerated: ${apiKey._id}`);

    res.status(200).json({
      success: true,
      message: 'API key regenerated successfully',
      data: {
        id: apiKey._id,
        name: apiKey.name,
        key: rawKey,
        prefix: apiKey.prefix,
        permissions: apiKey.permissions,
        status: apiKey.status,
      },
      warning: 'Please save this API key securely. You will not be able to see it again.',
    });
  } catch (error) {
    logger.error(`Regenerate API key error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Failed to regenerate API key',
      error: error.message,
    });
  }
};
