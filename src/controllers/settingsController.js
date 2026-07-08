import Settings from '../models/Settings.js';
import logger from '../utils/logger.js';

// @desc    Get all settings
// @route   GET /api/v1/settings
// @access  Private
export const getAllSettings = async (req, res, next) => {
  try {
    const userId = req.user._id;

    const settings = await Settings.find({ userId }).select('-isEncrypted');

    // Group by category
    const grouped = {};
    settings.forEach((setting) => {
      if (!grouped[setting.category]) {
        grouped[setting.category] = [];
      }
      
      // Mask sensitive values in response
      const settingObj = setting.toObject();
      if (setting.isSensitive) {
        settingObj.value = '***HIDDEN***';
      }
      
      grouped[setting.category].push(settingObj);
    });

    res.status(200).json({
      success: true,
      count: settings.length,
      data: grouped,
    });
  } catch (error) {
    logger.error(`Get all settings error: ${error.message}`);
    next(error);
  }
};

// @desc    Get settings by category
// @route   GET /api/v1/settings/category/:category
// @access  Private
export const getSettingsByCategory = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { category } = req.params;

    const settings = await Settings.find({ userId, category }).select('-isEncrypted');

    const result = settings.map((setting) => {
      const settingObj = setting.toObject();
      if (setting.isSensitive) {
        settingObj.value = '***HIDDEN***';
      }
      return settingObj;
    });

    res.status(200).json({
      success: true,
      count: result.length,
      data: result,
    });
  } catch (error) {
    logger.error(`Get settings by category error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single setting
// @route   GET /api/v1/settings/:id
// @access  Private
export const getSetting = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const setting = await Settings.findOne({ _id: req.params.id, userId });

    if (!setting) {
      return res.status(404).json({
        success: false,
        message: 'Setting not found',
      });
    }

    const settingObj = setting.toObject();
    if (setting.isSensitive) {
      settingObj.value = '***HIDDEN***';
    }

    res.status(200).json({
      success: true,
      data: settingObj,
    });
  } catch (error) {
    logger.error(`Get setting error: ${error.message}`);
    next(error);
  }
};

// @desc    Get decrypted setting value (admin only)
// @route   GET /api/v1/settings/:id/decrypt
// @access  Private/Admin
export const getDecryptedSetting = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const setting = await Settings.findOne({ _id: req.params.id, userId });

    if (!setting) {
      return res.status(404).json({
        success: false,
        message: 'Setting not found',
      });
    }

    const decryptedValue = setting.getDecryptedValue();

    res.status(200).json({
      success: true,
      data: {
        key: setting.key,
        value: decryptedValue,
        category: setting.category,
      },
    });
  } catch (error) {
    logger.error(`Get decrypted setting error: ${error.message}`);
    next(error);
  }
};

// @desc    Create or update setting
// @route   POST /api/v1/settings
// @access  Private
export const createOrUpdateSetting = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { category, key, value, description, dataType, isSensitive, isRequired } = req.body;

    if (!category || !key || value === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Category, key, and value are required',
      });
    }

    // Check if setting exists
    let setting = await Settings.findOne({ userId, category, key });

    if (setting) {
      // Update existing setting
      if (!setting.isEditable) {
        return res.status(403).json({
          success: false,
          message: 'This setting is not editable',
        });
      }

      setting.value = String(value);
      if (description) setting.description = description;
      if (dataType) setting.dataType = dataType;
      if (isSensitive !== undefined) setting.isSensitive = isSensitive;
      if (isRequired !== undefined) setting.isRequired = isRequired;
      
      // Reset encryption flag to re-encrypt with new value
      if (setting.isSensitive) {
        setting.isEncrypted = false;
      }

      await setting.save();

      logger.info(`Setting updated: ${category}.${key} by user ${userId}`);
    } else {
      // Create new setting
      setting = await Settings.create({
        userId,
        category,
        key,
        value: String(value),
        description,
        dataType: dataType || 'string',
        isSensitive: isSensitive || false,
        isRequired: isRequired || false,
      });

      logger.info(`Setting created: ${category}.${key} by user ${userId}`);
    }

    const settingObj = setting.toObject();
    if (setting.isSensitive) {
      settingObj.value = '***HIDDEN***';
    }

    res.status(200).json({
      success: true,
      message: setting ? 'Setting updated successfully' : 'Setting created successfully',
      data: settingObj,
    });
  } catch (error) {
    logger.error(`Create/update setting error: ${error.message}`);
    next(error);
  }
};

// @desc    Update setting value
// @route   PUT /api/v1/settings/:id
// @access  Private
export const updateSetting = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { value, description } = req.body;

    const setting = await Settings.findOne({ _id: req.params.id, userId });

    if (!setting) {
      return res.status(404).json({
        success: false,
        message: 'Setting not found',
      });
    }

    if (!setting.isEditable) {
      return res.status(403).json({
        success: false,
        message: 'This setting is not editable',
      });
    }

    if (value !== undefined) {
      setting.value = String(value);
      // Reset encryption flag to re-encrypt with new value
      if (setting.isSensitive) {
        setting.isEncrypted = false;
      }
    }

    if (description !== undefined) {
      setting.description = description;
    }

    await setting.save();

    logger.info(`Setting updated: ${setting.category}.${setting.key} by user ${userId}`);

    const settingObj = setting.toObject();
    if (setting.isSensitive) {
      settingObj.value = '***HIDDEN***';
    }

    res.status(200).json({
      success: true,
      message: 'Setting updated successfully',
      data: settingObj,
    });
  } catch (error) {
    logger.error(`Update setting error: ${error.message}`);
    next(error);
  }
};

// @desc    Bulk update settings
// @route   PUT /api/v1/settings/bulk
// @access  Private
export const bulkUpdateSettings = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { settings } = req.body;

    if (!Array.isArray(settings) || settings.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Settings array is required',
      });
    }

    const updated = [];
    const errors = [];

    for (const item of settings) {
      try {
        const { category, key, value } = item;

        if (!category || !key || value === undefined) {
          errors.push({ item, error: 'Category, key, and value are required' });
          continue;
        }

        const setting = await Settings.findOne({ userId, category, key });

        if (!setting) {
          errors.push({ item, error: 'Setting not found' });
          continue;
        }

        if (!setting.isEditable) {
          errors.push({ item, error: 'Setting is not editable' });
          continue;
        }

        setting.value = String(value);
        if (setting.isSensitive) {
          setting.isEncrypted = false;
        }

        await setting.save();
        updated.push({ category, key });
      } catch (error) {
        errors.push({ item, error: error.message });
      }
    }

    logger.info(`Bulk settings update: ${updated.length} updated, ${errors.length} errors by user ${userId}`);

    res.status(200).json({
      success: true,
      message: `${updated.length} settings updated successfully`,
      data: {
        updated,
        errors,
      },
    });
  } catch (error) {
    logger.error(`Bulk update settings error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete setting
// @route   DELETE /api/v1/settings/:id
// @access  Private
export const deleteSetting = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const setting = await Settings.findOne({ _id: req.params.id, userId });

    if (!setting) {
      return res.status(404).json({
        success: false,
        message: 'Setting not found',
      });
    }

    if (!setting.isEditable) {
      return res.status(403).json({
        success: false,
        message: 'This setting cannot be deleted',
      });
    }

    if (setting.isRequired) {
      return res.status(403).json({
        success: false,
        message: 'Required settings cannot be deleted',
      });
    }

    await setting.deleteOne();

    logger.info(`Setting deleted: ${setting.category}.${setting.key} by user ${userId}`);

    res.status(200).json({
      success: true,
      message: 'Setting deleted successfully',
    });
  } catch (error) {
    logger.error(`Delete setting error: ${error.message}`);
    next(error);
  }
};

// @desc    Initialize settings from environment variables
// @route   POST /api/v1/settings/initialize
// @access  Private/Admin
export const initializeSettings = async (req, res, next) => {
  try {
    const userId = req.user._id;

    await Settings.initializeFromEnv(userId);

    logger.info(`Settings initialized from environment for user ${userId}`);

    res.status(200).json({
      success: true,
      message: 'Settings initialized successfully from environment variables',
    });
  } catch (error) {
    logger.error(`Initialize settings error: ${error.message}`);
    next(error);
  }
};

// @desc    Export settings as JSON
// @route   GET /api/v1/settings/export
// @access  Private
export const exportSettings = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { includeSensitive } = req.query;

    const settings = await Settings.find({ userId });

    const exportData = settings.map((setting) => {
      const data = {
        category: setting.category,
        key: setting.key,
        value: setting.isSensitive && includeSensitive !== 'true' ? '***HIDDEN***' : setting.getDecryptedValue(),
        description: setting.description,
        dataType: setting.dataType,
        isSensitive: setting.isSensitive,
        isRequired: setting.isRequired,
      };
      return data;
    });

    res.status(200).json({
      success: true,
      data: exportData,
    });
  } catch (error) {
    logger.error(`Export settings error: ${error.message}`);
    next(error);
  }
};

// @desc    Import settings from JSON
// @route   POST /api/v1/settings/import
// @access  Private/Admin
export const importSettings = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { settings, overwrite } = req.body;

    if (!Array.isArray(settings) || settings.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Settings array is required',
      });
    }

    const imported = [];
    const skipped = [];
    const errors = [];

    for (const item of settings) {
      try {
        const { category, key, value, description, dataType, isSensitive, isRequired } = item;

        if (!category || !key || value === undefined) {
          errors.push({ item, error: 'Category, key, and value are required' });
          continue;
        }

        const existing = await Settings.findOne({ userId, category, key });

        if (existing && !overwrite) {
          skipped.push({ category, key });
          continue;
        }

        await Settings.findOneAndUpdate(
          { userId, category, key },
          {
            value: String(value),
            description,
            dataType: dataType || 'string',
            isSensitive: isSensitive || false,
            isRequired: isRequired || false,
            isEncrypted: false, // Will be encrypted on save if isSensitive
          },
          { upsert: true, new: true }
        );

        imported.push({ category, key });
      } catch (error) {
        errors.push({ item, error: error.message });
      }
    }

    logger.info(`Settings import: ${imported.length} imported, ${skipped.length} skipped, ${errors.length} errors by user ${userId}`);

    res.status(200).json({
      success: true,
      message: `${imported.length} settings imported successfully`,
      data: {
        imported,
        skipped,
        errors,
      },
    });
  } catch (error) {
    logger.error(`Import settings error: ${error.message}`);
    next(error);
  }
};

// @desc    Reset settings to defaults
// @route   POST /api/v1/settings/reset
// @access  Private/Admin
export const resetSettings = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { category } = req.body;

    let query = { userId };
    if (category) {
      query.category = category;
    }

    await Settings.deleteMany(query);
    await Settings.initializeFromEnv(userId);

    logger.info(`Settings reset for user ${userId}${category ? ` (category: ${category})` : ''}`);

    res.status(200).json({
      success: true,
      message: category ? `Settings reset for category: ${category}` : 'All settings reset to defaults',
    });
  } catch (error) {
    logger.error(`Reset settings error: ${error.message}`);
    next(error);
  }
};

// @desc    Test setting connection (e.g., test SMTP, WhatsApp API)
// @route   POST /api/v1/settings/test/:category
// @access  Private
export const testSettingConnection = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { category } = req.params;

    const settings = await Settings.getCategorySettings(userId, category);

    let testResult = { success: false, message: 'Test not implemented for this category' };

    // Implement specific tests based on category
    switch (category) {
      case 'whatsapp':
        // Test WhatsApp API connection
        testResult = await testWhatsAppConnection(settings);
        break;
      case 'email':
        // Test SMTP connection
        testResult = await testEmailConnection(settings);
        break;
      case 'redis':
        // Test Redis connection
        testResult = await testRedisConnection(settings);
        break;
      case 'database':
        // Test MongoDB connection
        testResult = await testDatabaseConnection(settings);
        break;
      default:
        break;
    }

    res.status(200).json({
      success: testResult.success,
      message: testResult.message,
      data: testResult.data,
    });
  } catch (error) {
    logger.error(`Test setting connection error: ${error.message}`);
    next(error);
  }
};

// Helper functions for testing connections
async function testWhatsAppConnection(settings) {
  try {
    const axios = (await import('axios')).default;
    const response = await axios.get(
      `${settings.WHATSAPP_API_URL}/${settings.WHATSAPP_PHONE_NUMBER_ID}`,
      {
        headers: {
          Authorization: `Bearer ${settings.WHATSAPP_ACCESS_TOKEN}`,
        },
      }
    );
    return { success: true, message: 'WhatsApp API connection successful', data: response.data };
  } catch (error) {
    return { success: false, message: `WhatsApp API connection failed: ${error.message}` };
  }
}

async function testEmailConnection(settings) {
  // Implement SMTP test
  return { success: true, message: 'Email test not fully implemented yet' };
}

async function testRedisConnection(settings) {
  // Implement Redis test
  return { success: true, message: 'Redis test not fully implemented yet' };
}

async function testDatabaseConnection(settings) {
  // MongoDB is already connected, just check status
  const mongoose = (await import('mongoose')).default;
  return {
    success: mongoose.connection.readyState === 1,
    message: mongoose.connection.readyState === 1 ? 'Database connected' : 'Database not connected',
  };
}

export default {
  getAllSettings,
  getSettingsByCategory,
  getSetting,
  getDecryptedSetting,
  createOrUpdateSetting,
  updateSetting,
  bulkUpdateSettings,
  deleteSetting,
  initializeSettings,
  exportSettings,
  importSettings,
  resetSettings,
  testSettingConnection,
};
