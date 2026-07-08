import WhatsAppNumber from '../models/WhatsAppNumber.js';
import Client from '../models/Client.js';
import logger from '../utils/logger.js';
import axios from 'axios';

const fetchAllWabaPhoneNumbers = async ({ apiVersion, businessAccountId, accessToken }) => {
  const phoneNumbers = [];
  let url = `https://graph.facebook.com/${apiVersion}/${businessAccountId}/phone_numbers`;
  const params = {
    limit: 100,
    fields:
      'id,display_phone_number,verified_name,code_verification_status,quality_rating,platform_type',
  };

  while (url) {
    const response = await axios.get(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      params,
    });

    phoneNumbers.push(...(response.data.data || []));
    url = response.data.paging?.next || null;
  }

  return phoneNumbers;
};

const fetchOwnedWabasForBusinessId = async ({ apiVersion, accessToken, facebookBusinessId }) => {
  const wabas = [];
  let url = `https://graph.facebook.com/${apiVersion}/${facebookBusinessId}/owned_whatsapp_business_accounts`;
  const params = {
    limit: 100,
    fields: 'id,name',
  };

  while (url) {
    const response = await axios.get(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      params,
    });

    wabas.push(
      ...(response.data.data || []).map((waba) => ({
        businessAccountId: waba.id,
        businessAccountName: waba.name,
        businessName: null,
        facebookBusinessId,
      }))
    );
    url = response.data.paging?.next || null;
  }

  return wabas;
};

const fetchAccessibleWabas = async ({ apiVersion, accessToken, fallbackBusinessAccountId, facebookBusinessId }) => {
  if (facebookBusinessId) {
    return fetchOwnedWabasForBusinessId({ apiVersion, accessToken, facebookBusinessId });
  }

  const wabas = new Map();
  if (fallbackBusinessAccountId) {
    wabas.set(fallbackBusinessAccountId, {
      businessAccountId: fallbackBusinessAccountId,
      businessAccountName: 'Configured WABA',
      businessName: null,
    });
  }

  let url = `https://graph.facebook.com/${apiVersion}/me/businesses`;
  const params = {
    limit: 100,
    fields: 'id,name,owned_whatsapp_business_accounts{id,name}',
  };

  while (url) {
    const response = await axios.get(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      params,
    });

    for (const business of response.data.data || []) {
      for (const waba of business.owned_whatsapp_business_accounts?.data || []) {
        wabas.set(waba.id, {
          businessAccountId: waba.id,
          businessAccountName: waba.name,
          businessName: business.name,
          facebookBusinessId: business.id,
        });
      }
    }

    url = response.data.paging?.next || null;
  }

  return Array.from(wabas.values());
};

// Helper function to get region from country code
const getRegionFromCountryCode = (phoneNumber) => {
  const countryCode = phoneNumber.match(/^\+(\d{1,3})/)?.[1];
  const regionMap = {
    '1': 'North America',
    '44': 'Europe',
    '91': 'Asia',
    '61': 'Oceania',
    '55': 'South America',
    '27': 'Africa',
    '86': 'Asia',
    '81': 'Asia',
    '49': 'Europe',
    '33': 'Europe',
    '39': 'Europe',
    '34': 'Europe',
    '7': 'Europe',
    '52': 'North America',
    '54': 'South America',
    '62': 'Asia',
    '63': 'Asia',
    '65': 'Asia',
    '66': 'Asia',
    '82': 'Asia',
    '84': 'Asia',
    '90': 'Europe',
    '92': 'Asia',
    '93': 'Asia',
    '94': 'Asia',
    '95': 'Asia',
    '98': 'Asia',
  };
  return regionMap[countryCode] || 'Unknown';
};

// @desc    Sync WhatsApp numbers from Cloud API
// @route   POST /api/v1/whatsapp-numbers/sync
// @access  Private
export const syncWhatsAppNumbers = async (req, res, next) => {
  try {
    const client = await Client.findOne({ userId: req.user._id });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business Account not configured',
      });
    }

    // Get decrypted WhatsApp credentials
    const whatsappCreds = client.getDecryptedWhatsAppCredentials();
    const { facebookBusinessId, businessAccountId, accessToken, apiVersion } = whatsappCreds;

    try {
      let wabas = [];
      const syncWarnings = [];
      try {
        wabas = await fetchAccessibleWabas({
          apiVersion,
          accessToken,
          facebookBusinessId,
          fallbackBusinessAccountId: businessAccountId,
        });
      } catch (discoverError) {
        logger.warn(`Failed to discover all WABAs, falling back to configured WABA: ${discoverError.message}`);
        syncWarnings.push(`Could not discover all WABAs: ${discoverError.response?.data?.error?.message || discoverError.message}`);
        wabas = [{ businessAccountId, businessAccountName: 'Configured WABA', businessName: null }];
      }

      const phoneNumbers = [];
      for (const waba of wabas) {
        try {
          const wabaPhoneNumbers = await fetchAllWabaPhoneNumbers({
            apiVersion,
            businessAccountId: waba.businessAccountId,
            accessToken,
          });
          phoneNumbers.push(
            ...wabaPhoneNumbers.map((phoneNumber) => ({
              ...phoneNumber,
              whatsappBusinessAccountId: waba.businessAccountId,
              whatsappBusinessAccountName: waba.businessAccountName,
              facebookBusinessName: waba.businessName,
              facebookBusinessId: waba.facebookBusinessId,
            }))
          );
        } catch (wabaError) {
          logger.warn(`Failed to fetch phone numbers for WABA ${waba.businessAccountId}: ${wabaError.message}`);
          syncWarnings.push(
            `Could not fetch numbers for WABA ${waba.businessAccountId}: ${wabaError.response?.data?.error?.message || wabaError.message}`
          );
        }
      }

      const syncedNumbers = [];

      // Process each phone number
      let defaultWasSet = false;
      for (const phoneData of phoneNumbers) {
        // Fetch detailed info for each number
        let detailedInfo = null;
        try {
          const detailResponse = await axios.get(
            `https://graph.facebook.com/${apiVersion}/${phoneData.id}`,
            {
              headers: {
                Authorization: `Bearer ${accessToken}`,
              },
              params: {
                fields: 'id,display_phone_number,verified_name,code_verification_status,quality_rating,platform_type,is_official_business_account',
              },
            }
          );
          detailedInfo = detailResponse.data;
        } catch (detailError) {
          logger.warn(`Failed to fetch details for ${phoneData.id}: ${detailError.message}`);
        }

        const displayPhone = phoneData.display_phone_number || phoneData.phone_number || 'Unknown';
        const region = getRegionFromCountryCode(displayPhone);
        const shouldBeDefault =
          phoneData.id === client.whatsappConfig?.phoneNumberId ||
          (!client.whatsappConfig?.phoneNumberId && !defaultWasSet);

        if (shouldBeDefault) {
          await WhatsAppNumber.updateMany(
            { clientId: client._id },
            { $set: { isDefault: false } }
          );
        }

        // Find existing record by phoneNumber or phoneNumberId to avoid duplicates
        const whatsappNumber = await WhatsAppNumber.findOneAndUpdate(
          {
            clientId: client._id,
            $or: [
              { phoneNumber: displayPhone },
              { phoneNumberId: phoneData.id }
            ]
          },
          {
            $set: {
              phoneNumber: displayPhone,
              name: `${detailedInfo?.verified_name || 'WhatsApp Number'} - ${region}`,
              status:
                (detailedInfo?.platform_type || phoneData.platform_type) ===
                  'CLOUD_API' ||
                (detailedInfo?.code_verification_status ||
                  phoneData.code_verification_status) === 'VERIFIED'
                  ? 'active'
                  : 'pending',
              type: 'Business',
              region,
              clientId: client._id,
              whatsappBusinessAccountId: phoneData.whatsappBusinessAccountId || businessAccountId,
              phoneNumberId: phoneData.id,
              isDefault: shouldBeDefault,
              lastSync: new Date(),
              metadata: {
                displayName: phoneData.display_phone_number,
                verifiedName: detailedInfo?.verified_name || phoneData.verified_name,
                quality: detailedInfo?.quality_rating || 'UNKNOWN',
                platformType: detailedInfo?.platform_type || phoneData.platform_type,
                codeVerificationStatus:
                  detailedInfo?.code_verification_status ||
                  phoneData.code_verification_status,
                whatsappBusinessAccountName: phoneData.whatsappBusinessAccountName,
                facebookBusinessName: phoneData.facebookBusinessName,
                facebookBusinessId: phoneData.facebookBusinessId,
              },
            },
          },
          {
            upsert: true,
            new: true,
            setDefaultsOnInsert: true,
          }
        );

        if (shouldBeDefault) {
          defaultWasSet = true;
          if (client.whatsappConfig.phoneNumberId !== phoneData.id) {
            client.whatsappConfig.phoneNumberId = phoneData.id;
            await client.save();
          }
        }

        syncedNumbers.push(whatsappNumber);
      }

      logger.info(`Synced ${syncedNumbers.length} WhatsApp numbers for client ${client.name}`);

      res.status(200).json({
        success: true,
        message: `Successfully synced ${syncedNumbers.length} WhatsApp number(s)`,
        data: {
          count: syncedNumbers.length,
          numbers: syncedNumbers,
          discoveredWabas: wabas.map((waba) => ({
            businessAccountId: waba.businessAccountId,
            businessAccountName: waba.businessAccountName,
            businessName: waba.businessName,
          })),
          warnings: syncWarnings,
        },
      });
    } catch (apiError) {
      logger.error(`WhatsApp API error: ${apiError.message}`);
      return res.status(400).json({
        success: false,
        message: 'Failed to sync WhatsApp numbers',
        error: {
          message: apiError.response?.data?.error?.message || apiError.message,
          code: apiError.response?.data?.error?.code,
        },
      });
    }
  } catch (error) {
    logger.error(`Sync WhatsApp numbers error: ${error.message}`);
    next(error);
  }
};

// @desc    Get all WhatsApp numbers for client
// @route   GET /api/v1/whatsapp-numbers
// @access  Private
export const getWhatsAppNumbers = async (req, res, next) => {
  try {
    const client = await Client.findOne({ userId: req.user._id });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 10;
    const skip = (page - 1) * limit;

    // Build filter
    const filter = { clientId: client._id };
    if (req.query.status) {
      filter.status = req.query.status;
    }
    if (req.query.region) {
      filter.region = req.query.region;
    }

    const numbers = await WhatsAppNumber.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await WhatsAppNumber.countDocuments(filter);

    // Format response with computed fields
    const formattedNumbers = numbers.map((num) => ({
      id: num._id,
      phone: num.phoneNumber,
      name: num.name,
      status: num.status,
      type: num.type,
      messagesToday: num.messagesToday,
      queueSize: num.queueSize,
      lastSync: num.lastSync ? formatLastSync(num.lastSync) : 'Never',
      region: num.region,
      phoneNumberId: num.phoneNumberId,
      whatsappBusinessAccountId: num.whatsappBusinessAccountId,
      isDefault: num.isDefault,
      metadata: num.metadata,
      createdAt: num.createdAt,
      updatedAt: num.updatedAt,
    }));

    res.status(200).json({
      success: true,
      count: numbers.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: formattedNumbers,
    });
  } catch (error) {
    logger.error(`Get WhatsApp numbers error: ${error.message}`);
    next(error);
  }
};

// Helper function to format last sync time
const formatLastSync = (lastSync) => {
  const now = new Date();
  const diff = now - new Date(lastSync);
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} minute${minutes > 1 ? 's' : ''} ago`;
  if (hours < 24) return `${hours} hour${hours > 1 ? 's' : ''} ago`;
  return `${days} day${days > 1 ? 's' : ''} ago`;
};

// @desc    Get single WhatsApp number
// @route   GET /api/v1/whatsapp-numbers/:id
// @access  Private
export const getWhatsAppNumber = async (req, res, next) => {
  try {
    const client = await Client.findOne({ userId: req.user._id });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    const number = await WhatsAppNumber.findOne({
      _id: req.params.id,
      clientId: client._id,
    });

    if (!number) {
      return res.status(404).json({
        success: false,
        message: 'WhatsApp number not found',
      });
    }

    res.status(200).json({
      success: true,
      data: {
        id: number._id,
        phone: number.phoneNumber,
        name: number.name,
        status: number.status,
        type: number.type,
        messagesToday: number.messagesToday,
        messagesThisMonth: number.messagesThisMonth,
        totalMessages: number.totalMessages,
        queueSize: number.queueSize,
        lastSync: number.lastSync ? formatLastSync(number.lastSync) : 'Never',
        region: number.region,
        phoneNumberId: number.phoneNumberId,
        whatsappBusinessAccountId: number.whatsappBusinessAccountId,
        isDefault: number.isDefault,
        metadata: number.metadata,
        settings: number.settings,
        createdAt: number.createdAt,
        updatedAt: number.updatedAt,
      },
    });
  } catch (error) {
    logger.error(`Get WhatsApp number error: ${error.message}`);
    next(error);
  }
};

// @desc    Create WhatsApp number manually
// @route   POST /api/v1/whatsapp-numbers
// @access  Private
export const createWhatsAppNumber = async (req, res, next) => {
  try {
    const { phoneNumber, name, phoneNumberId, region } = req.body;

    const client = await Client.findOne({ userId: req.user._id });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    const numberLimit = await getWhatsAppNumberLimit(client._id);
    const numberCount = await WhatsAppNumber.countDocuments({ clientId: client._id });
    if (numberLimit !== -1 && numberCount >= numberLimit) {
      return sendNumberLimitResponse(res, numberLimit);
    }

    // Check if number already exists
    const existingNumber = await WhatsAppNumber.findOne({
      $or: [{ phoneNumber }, { phoneNumberId }],
      clientId: client._id,
    });

    if (existingNumber) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp number already exists',
      });
    }

    const number = await WhatsAppNumber.create({
      phoneNumber,
      name,
      phoneNumberId,
      region: region || getRegionFromCountryCode(phoneNumber),
      clientId: client._id,
      whatsappBusinessAccountId: client.whatsappConfig?.businessAccountId,
      status: 'pending',
      type: 'Business',
    });

    logger.info(`WhatsApp number created: ${phoneNumber} for client ${client.name}`);

    res.status(201).json({
      success: true,
      message: 'WhatsApp number created successfully',
      data: number,
    });
  } catch (error) {
    logger.error(`Create WhatsApp number error: ${error.message}`);
    next(error);
  }
};

// @desc    Update WhatsApp number
// @route   PUT /api/v1/whatsapp-numbers/:id
// @access  Private
export const updateWhatsAppNumber = async (req, res, next) => {
  try {
    const client = await Client.findOne({ userId: req.user._id });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    let number = await WhatsAppNumber.findOne({
      _id: req.params.id,
      clientId: client._id,
    });

    if (!number) {
      return res.status(404).json({
        success: false,
        message: 'WhatsApp number not found',
      });
    }

    // Update allowed fields
    const allowedFields = ['name', 'status', 'settings'];
    const updates = {};

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    });

    number = await WhatsAppNumber.findByIdAndUpdate(
      req.params.id,
      updates,
      {
        new: true,
        runValidators: true,
      }
    );

    logger.info(`WhatsApp number updated: ${number.phoneNumber}`);

    res.status(200).json({
      success: true,
      message: 'WhatsApp number updated successfully',
      data: number,
    });
  } catch (error) {
    logger.error(`Update WhatsApp number error: ${error.message}`);
    next(error);
  }
};

// @desc    Set default WhatsApp number for sending
// @route   PUT /api/v1/whatsapp-numbers/:id/default
// @access  Private
export const setDefaultWhatsAppNumber = async (req, res, next) => {
  try {
    const client = await Client.findOne({ userId: req.user._id });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    const number = await WhatsAppNumber.findOne({
      _id: req.params.id,
      clientId: client._id,
    });

    if (!number) {
      return res.status(404).json({
        success: false,
        message: 'WhatsApp number not found',
      });
    }

    await WhatsAppNumber.updateMany(
      { clientId: client._id, _id: { $ne: number._id } },
      { $set: { isDefault: false } }
    );

    number.isDefault = true;
    number.status = number.status === 'pending' ? 'active' : number.status;
    await number.save();

    client.whatsappConfig.phoneNumberId = number.phoneNumberId;
    await client.save();

    logger.info(`Default WhatsApp number set to ${number.phoneNumber} for client ${client.name}`);

    res.status(200).json({
      success: true,
      message: 'Default WhatsApp number updated',
      data: number,
    });
  } catch (error) {
    logger.error(`Set default WhatsApp number error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete WhatsApp number
// @route   DELETE /api/v1/whatsapp-numbers/:id
// @access  Private
export const deleteWhatsAppNumber = async (req, res, next) => {
  try {
    const client = await Client.findOne({ userId: req.user._id });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    const number = await WhatsAppNumber.findOne({
      _id: req.params.id,
      clientId: client._id,
    });

    if (!number) {
      return res.status(404).json({
        success: false,
        message: 'WhatsApp number not found',
      });
    }

    await number.deleteOne();

    logger.info(`WhatsApp number deleted: ${number.phoneNumber}`);

    res.status(200).json({
      success: true,
      message: 'WhatsApp number deleted successfully',
      data: {},
    });
  } catch (error) {
    logger.error(`Delete WhatsApp number error: ${error.message}`);
    next(error);
  }
};

// @desc    Get WhatsApp number statistics
// @route   GET /api/v1/whatsapp-numbers/stats
// @access  Private
export const getWhatsAppNumberStats = async (req, res, next) => {
  try {
    const client = await Client.findOne({ userId: req.user._id });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    const numbers = await WhatsAppNumber.find({ clientId: client._id });

    const stats = {
      total: numbers.length,
      active: numbers.filter((n) => n.status === 'active').length,
      pending: numbers.filter((n) => n.status === 'pending').length,
      disconnected: numbers.filter((n) => n.status === 'disconnected').length,
      totalMessagesToday: numbers.reduce((sum, n) => sum + n.messagesToday, 0),
      totalMessagesThisMonth: numbers.reduce((sum, n) => sum + n.messagesThisMonth, 0),
      totalQueueSize: numbers.reduce((sum, n) => sum + n.queueSize, 0),
      byRegion: {},
    };

    // Group by region
    numbers.forEach((num) => {
      if (!stats.byRegion[num.region]) {
        stats.byRegion[num.region] = 0;
      }
      stats.byRegion[num.region]++;
    });

    res.status(200).json({
      success: true,
      data: stats,
    });
  } catch (error) {
    logger.error(`Get WhatsApp number stats error: ${error.message}`);
    next(error);
  }
};

export default {
  syncWhatsAppNumbers,
  getWhatsAppNumbers,
  getWhatsAppNumber,
  createWhatsAppNumber,
  updateWhatsAppNumber,
  deleteWhatsAppNumber,
  setDefaultWhatsAppNumber,
  getWhatsAppNumberStats,
};
