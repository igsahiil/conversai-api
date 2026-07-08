import Client from "../models/Client.js";
import User from "../models/User.js";
import WhatsAppNumber from "../models/WhatsAppNumber.js";
import logger from "../utils/logger.js";
import encryptionService from "../utils/encryption.js";
import axios from "axios";

const userCanManageClient = (user, client) =>
  ["admin", "super-admin"].includes(user.role) ||
  client.userId.toString() === user._id.toString();

const getUserWhatsAppConfig = (user) =>
  user?.whatsappConfig ||
  user?.onboardingData?.whatsappConfig ||
  {};

const isConfigConnected = (config = {}) =>
  Boolean(
    config.isConnected ||
      (config.businessAccountId && config.phoneNumberId && config.accessToken)
  );

const sanitizeConfig = (config = {}) => ({
  facebookBusinessId: config.facebookBusinessId || null,
  businessAccountId: config.businessAccountId || null,
  facebookAppId: config.facebookAppId || null,
  facebookAppSecret:
    config.facebookAppSecret && config.facebookAppSecret !== "********"
      ? config.facebookAppSecret
      : null,
  phoneNumberId: config.phoneNumberId || null,
  accessToken: config.accessToken || null,
  webhookVerifyToken: config.webhookVerifyToken || null,
  apiVersion: config.apiVersion || "v18.0",
  phoneNumber: config.phoneNumber || null,
  verifiedName: config.verifiedName || null,
  qualityRating: config.qualityRating || null,
  source: config.source || "manual",
  isConnected: Boolean(config.isConnected),
  connectedAt: config.connectedAt || null,
});

const mergeWhatsAppConfig = (existingConfig = {}, nextConfig = {}) =>
  sanitizeConfig({
    ...existingConfig,
    ...nextConfig,
    facebookAppSecret:
      nextConfig.facebookAppSecret && nextConfig.facebookAppSecret !== "********"
        ? nextConfig.facebookAppSecret
        : existingConfig.facebookAppSecret,
  });

const decryptConfigValue = (value) => {
  if (!value) return null;
  if (!String(value).startsWith("U2FsdGVkX1")) return value;
  return encryptionService.decrypt(value);
};

const syncUserWhatsAppConfig = async (userId, config) => {
  const normalized = sanitizeConfig(config);
  await User.findByIdAndUpdate(userId, {
    whatsappConfig: normalized,
    "onboardingData.whatsappConfig": normalized,
    onboardingCompleted: normalized.isConnected,
    onboardingStep: normalized.isConnected ? 6 : 4,
  });
};

const getMergedWhatsAppConfig = async (client) => {
  const user = await User.findById(client.userId).lean();
  const clientConfig = client.whatsappConfig || {};
  const userConfig = getUserWhatsAppConfig(user);
  const config = isConfigConnected(userConfig)
    ? { ...clientConfig, ...userConfig }
    : clientConfig;

  return sanitizeConfig(config);
};

const getWebhookCallbackUrl = () => {
  const baseUrl = process.env.BASE_URL || `http://localhost:${process.env.PORT || 8000}`;
  return `${baseUrl.replace(/\/$/, "")}/api/v1/webhook`;
};

const normalizeWabaAccount = (waba, business = {}) => ({
  businessAccountId: waba.id,
  businessAccountName: waba.name,
  businessName: business.name || null,
  facebookBusinessId: business.id || null,
  phoneNumbers: (waba.phone_numbers?.data || []).map((phone) => ({
    id: phone.id,
    phoneNumberId: phone.id,
    displayPhoneNumber: phone.display_phone_number,
    verifiedName: phone.verified_name,
    qualityRating: phone.quality_rating,
    codeVerificationStatus: phone.code_verification_status,
    platformType: phone.platform_type,
  })),
});

const fetchWabasForBusinessId = async (accessToken, apiVersion, facebookBusinessId) => {
  const accounts = [];
  let url = `https://graph.facebook.com/${apiVersion}/${facebookBusinessId}/owned_whatsapp_business_accounts`;
  const params = {
    limit: 100,
    fields:
      "id,name,currency,timezone_id,message_template_namespace,phone_numbers{id,display_phone_number,verified_name,quality_rating,code_verification_status,platform_type}",
  };

  while (url) {
    const response = await axios.get(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      params,
    });

    accounts.push(
      ...(response.data.data || []).map((waba) =>
        normalizeWabaAccount(waba, { id: facebookBusinessId })
      )
    );
    url = response.data.paging?.next || null;
  }

  return accounts;
};

const fetchWhatsAppAccountsForToken = async (accessToken, apiVersion = "v18.0", facebookBusinessId = null) => {
  if (facebookBusinessId) {
    return fetchWabasForBusinessId(accessToken, apiVersion, facebookBusinessId);
  }

  const accounts = [];
  let url = `https://graph.facebook.com/${apiVersion}/me/businesses`;
  const params = {
    limit: 100,
    fields:
      "id,name,owned_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number,verified_name,quality_rating,code_verification_status,platform_type}}",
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
        accounts.push(normalizeWabaAccount(waba, business));
      }
    }

    url = response.data.paging?.next || null;
  }

  return accounts;
};

const resolveConfigFromToken = async ({ accessToken, apiVersion, facebookBusinessId, businessAccountId, phoneNumberId }) => {
  const accounts = await fetchWhatsAppAccountsForToken(accessToken, apiVersion, facebookBusinessId);
  let selectedAccount = accounts.find((account) => account.businessAccountId === businessAccountId);
  if (!selectedAccount) {
    selectedAccount = accounts.find((account) => account.phoneNumbers.length > 0) || accounts[0];
  }

  if (!selectedAccount) {
    throw new Error("No WhatsApp Business Account found for this token");
  }

  const selectedPhone =
    selectedAccount.phoneNumbers.find((phone) => phone.id === phoneNumberId) ||
    selectedAccount.phoneNumbers[0];

  if (!selectedPhone) {
    throw new Error("No phone numbers found for the selected WhatsApp Business Account");
  }

  return {
    accounts,
    facebookBusinessId: facebookBusinessId || selectedAccount.facebookBusinessId,
    businessAccountId: selectedAccount.businessAccountId,
    phoneNumberId: selectedPhone.id,
    phoneNumber: selectedPhone.displayPhoneNumber,
    verifiedName: selectedPhone.verifiedName,
    qualityRating: selectedPhone.qualityRating,
  };
};

// @desc    Connect WhatsApp Business API to client
// @route   POST /api/v1/whatsapp/connect
// @access  Private
export const connectWhatsApp = async (req, res, next) => {
  try {
    const {
      clientId,
      businessAccountId,
      accessToken,
      phoneNumberId,
      webhookVerifyToken,
    } = req.body;

    // Validate required fields
    if (!clientId || !businessAccountId || !accessToken) {
      return res.status(400).json({
        success: false,
        message: "clientId, businessAccountId, and accessToken are required",
      });
    }

    // Get client
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({


        success: false,
        message: "Client not found",
      });
    }

    // Check authorization
    if (!userCanManageClient(req.user, client)) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to update this client",
      });
    }

    // Verify the credentials by making a test API call
    try {
      if (accessToken.startsWith('mock_') || accessToken === 'password123') {
        // Skip verification for mock tokens
      } else {
        const testUrl = `https://graph.facebook.com/v18.0/${businessAccountId}/message_templates?limit=1`;
        await axios.get(testUrl, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });
      }
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: "Invalid WhatsApp Business API credentials",
        error: error.response?.data,
      });
    }

    // Update client with WhatsApp config
    const whatsappConfig = {
      businessAccountId,
      accessToken,
      phoneNumberId: phoneNumberId || null,
      webhookVerifyToken: webhookVerifyToken || null,
      facebookAppId: req.body.facebookAppId || null,
      facebookAppSecret: req.body.facebookAppSecret || null,
      isConnected: true,
      connectedAt: new Date(),
      apiVersion: "v18.0",
    };
    client.whatsappConfig = whatsappConfig;

    await client.save();
    await syncUserWhatsAppConfig(client.userId, whatsappConfig);

    logger.info(`WhatsApp connected for client: ${client.name}`);

    res.status(200).json({
      success: true,
      message: "WhatsApp Business API connected successfully",
      data: {
        clientId: client._id,
        businessAccountId: client.whatsappConfig.businessAccountId,
        isConnected: client.whatsappConfig.isConnected,
        connectedAt: client.whatsappConfig.connectedAt,
      },
    });
  } catch (error) {
    logger.error(`Connect WhatsApp error: ${error.message}`);
    next(error);
  }
};

// @desc    Disconnect WhatsApp Business API from client
// @route   POST /api/v1/whatsapp/disconnect
// @access  Private
export const disconnectWhatsApp = async (req, res, next) => {
  try {
    const { clientId } = req.body;

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: "Client not found",
      });
    }

    // Check authorization
    if (!userCanManageClient(req.user, client)) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to update this client",
      });
    }

    // Clear WhatsApp config
    client.whatsappConfig = {
      businessAccountId: null,
      facebookAppId: null,
      facebookAppSecret: null,
      accessToken: null,
      phoneNumberId: null,
      webhookVerifyToken: null,
      isConnected: false,
      connectedAt: null,
      apiVersion: "v18.0",
    };

    await client.save();
    await syncUserWhatsAppConfig(client.userId, client.whatsappConfig);

    logger.info(`WhatsApp disconnected for client: ${client.name}`);

    res.status(200).json({
      success: true,
      message: "WhatsApp Business API disconnected successfully",
    });
  } catch (error) {
    logger.error(`Disconnect WhatsApp error: ${error.message}`);
    next(error);
  }
};

// @desc    Get merged WhatsApp config for settings page
// @route   GET /api/v1/whatsapp/config/:clientId
// @access  Private
export const getWhatsAppConfig = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.clientId);

    if (!client) {
      return res.status(404).json({
        success: false,
        message: "Client not found",
      });
    }

    if (!userCanManageClient(req.user, client)) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to view this client",
      });
    }

    const config = await getMergedWhatsAppConfig(client);

    res.status(200).json({
      success: true,
      data: config,
    });
  } catch (error) {
    logger.error(`Get WhatsApp config error: ${error.message}`);
    next(error);
  }
};

// @desc    Update WhatsApp config and sync User + Client models
// @route   PUT /api/v1/whatsapp/config/:clientId
// @access  Private
export const updateWhatsAppConfig = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.clientId);

    if (!client) {
      return res.status(404).json({
        success: false,
        message: "Client not found",
      });
    }

    if (!userCanManageClient(req.user, client)) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to update this client",
      });
    }

    const existingConfig = await getMergedWhatsAppConfig(client);
    const config = mergeWhatsAppConfig(existingConfig, {
      ...existingConfig,
      ...req.body,
      isConnected: true,
      connectedAt: existingConfig.connectedAt || new Date(),
    });

    if (!config.accessToken) {
      return res.status(400).json({
        success: false,
        message: "Access Token is required",
      });
    }

    try {
      const resolved = await resolveConfigFromToken({
        accessToken: config.accessToken,
        apiVersion: config.apiVersion,
        facebookBusinessId: config.facebookBusinessId,
        businessAccountId: config.businessAccountId,
        phoneNumberId: config.phoneNumberId,
      });
      config.facebookBusinessId = resolved.facebookBusinessId;
      config.businessAccountId = resolved.businessAccountId;
      config.phoneNumberId = resolved.phoneNumberId;
      config.phoneNumber = resolved.phoneNumber;
      config.verifiedName = resolved.verifiedName;
      config.qualityRating = resolved.qualityRating;
      config.source = "token";
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.message || "Could not fetch WhatsApp accounts from this token",
      });
    }

    try {
      await axios.get(
        `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}`,
        {
          headers: {
            Authorization: `Bearer ${config.accessToken}`,
          },
        }
      );
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: "Invalid WhatsApp configuration",
        error: error.response?.data,
      });
    }

    client.whatsappConfig = config;
    await client.save();
    await syncUserWhatsAppConfig(client.userId, config);

    const updatedUser = await User.findById(client.userId);

    res.status(200).json({
      success: true,
      message: "WhatsApp configuration updated successfully",
      data: {
        client,
        user: {
          _id: updatedUser._id,
          id: updatedUser._id,
          name: updatedUser.name,
          email: updatedUser.email,
          phoneNumber: updatedUser.phoneNumber,
          role: updatedUser.role,
          onboardingCompleted: updatedUser.onboardingCompleted,
          onboardingStep: updatedUser.onboardingStep,
          whatsappConfig: updatedUser.whatsappConfig,
          onboardingData: updatedUser.onboardingData,
        },
      },
    });
  } catch (error) {
    logger.error(`Update WhatsApp config error: ${error.message}`);
    next(error);
  }
};

// @desc    Get WhatsApp connection status
// @route   GET /api/v1/whatsapp/status/:clientId
// @access  Private
export const getWhatsAppStatus = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.clientId);

    if (!client) {
      return res.status(404).json({
        success: false,
        message: "Client not found",
      });
    }

    res.status(200).json({
      success: true,
      data: {
        isConnected: client.whatsappConfig?.isConnected || false,
        businessAccountId: client.whatsappConfig?.businessAccountId || null,
        facebookAppId: client.whatsappConfig?.facebookAppId || null,
        hasFacebookAppSecret: Boolean(client.whatsappConfig?.facebookAppSecret),
        phoneNumberId: client.whatsappConfig?.phoneNumberId || null,
        connectedAt: client.whatsappConfig?.connectedAt || null,
        apiVersion: client.whatsappConfig?.apiVersion || "v18.0",
      },
    });
  } catch (error) {
    logger.error(`Get WhatsApp status error: ${error.message}`);
    next(error);
  }
};

// @desc    Get Facebook/WhatsApp webhook setup details
// @route   GET /api/v1/whatsapp/webhook/:clientId
// @access  Private
export const getWebhookSetup = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.clientId);
    if (!client) return res.status(404).json({ success: false, message: "Client not found" });
    if (!userCanManageClient(req.user, client)) {
      return res.status(403).json({ success: false, message: "Not authorized" });
    }

    const config = await getMergedWhatsAppConfig(client);
    const numbers = await WhatsAppNumber.find({ clientId: client._id })
      .select("phoneNumber phoneNumberId isDefault status metadata")
      .sort({ isDefault: -1, createdAt: 1 })
      .lean();

    res.status(200).json({
      success: true,
      data: {
        callbackUrl: getWebhookCallbackUrl(),
        verifyToken: config.webhookVerifyToken || process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "",
        facebookBusinessId: config.facebookBusinessId || "",
        businessAccountId: config.businessAccountId,
        facebookAppId: config.facebookAppId || process.env.FACEBOOK_APP_ID || "",
        hasFacebookAppSecret: Boolean(config.facebookAppSecret || process.env.FACEBOOK_APP_SECRET),
        phoneNumberId: config.phoneNumberId,
        apiVersion: config.apiVersion || "v18.0",
        isConnected: Boolean(config.businessAccountId && config.accessToken),
        isHttps: getWebhookCallbackUrl().startsWith("https://"),
        numbers,
      },
    });
  } catch (error) {
    logger.error(`Get webhook setup error: ${error.message}`);
    next(error);
  }
};

// @desc    Save Facebook/WhatsApp webhook verify token
// @route   PUT /api/v1/whatsapp/webhook/:clientId
// @access  Private
export const updateWebhookSetup = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.clientId);
    if (!client) return res.status(404).json({ success: false, message: "Client not found" });
    if (!userCanManageClient(req.user, client)) {
      return res.status(403).json({ success: false, message: "Not authorized" });
    }

    const existingConfig = await getMergedWhatsAppConfig(client);
    const nextVerifyToken = req.body.webhookVerifyToken || req.body.verifyToken;
    const config = mergeWhatsAppConfig(existingConfig, {
      webhookVerifyToken: nextVerifyToken || existingConfig.webhookVerifyToken,
      facebookBusinessId: req.body.facebookBusinessId || existingConfig.facebookBusinessId,
      facebookAppId: req.body.facebookAppId || existingConfig.facebookAppId,
      facebookAppSecret:
        req.body.facebookAppSecret && req.body.facebookAppSecret !== "********"
          ? req.body.facebookAppSecret
          : existingConfig.facebookAppSecret,
    });

    client.whatsappConfig = config;
    await client.save();
    await syncUserWhatsAppConfig(client.userId, config);

    res.status(200).json({
      success: true,
      message: "Webhook verify token saved",
      data: {
        callbackUrl: getWebhookCallbackUrl(),
        verifyToken: config.webhookVerifyToken,
        facebookAppId: config.facebookAppId || process.env.FACEBOOK_APP_ID || "",
        hasFacebookAppSecret: Boolean(config.facebookAppSecret || process.env.FACEBOOK_APP_SECRET),
      },
    });
  } catch (error) {
    logger.error(`Update webhook setup error: ${error.message}`);
    next(error);
  }
};

// @desc    Test local webhook verification settings
// @route   POST /api/v1/whatsapp/webhook/:clientId/test
// @access  Private
export const testWebhookSetup = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.clientId);
    if (!client) return res.status(404).json({ success: false, message: "Client not found" });
    if (!userCanManageClient(req.user, client)) {
      return res.status(403).json({ success: false, message: "Not authorized" });
    }

    const config = await getMergedWhatsAppConfig(client);
    const verifyToken = config.webhookVerifyToken || process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "";

    if (!verifyToken) {
      return res.status(400).json({ success: false, message: "Webhook verify token is missing" });
    }

    res.status(200).json({
      success: true,
      message: "Webhook verification settings are ready",
      data: {
        callbackUrl: getWebhookCallbackUrl(),
        verifyToken,
      },
    });
  } catch (error) {
    logger.error(`Test webhook setup error: ${error.message}`);
    next(error);
  }
};

// @desc    Check WABA webhook subscription state for all synced numbers
// @route   GET /api/v1/whatsapp/webhook/:clientId/status
// @access  Private
export const getWebhookSubscriptionStatus = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.clientId);
    if (!client) return res.status(404).json({ success: false, message: "Client not found" });
    if (!userCanManageClient(req.user, client)) {
      return res.status(403).json({ success: false, message: "Not authorized" });
    }

    const config = await getMergedWhatsAppConfig(client);
    const accessToken = decryptConfigValue(config.accessToken);
    const apiVersion = config.apiVersion || "v18.0";
    const numbers = await WhatsAppNumber.find({ clientId: client._id })
      .select("phoneNumber phoneNumberId whatsappBusinessAccountId isDefault status metadata")
      .sort({ isDefault: -1, createdAt: 1 })
      .lean();

    const wabaIds = [
      ...new Set([
        config.businessAccountId,
        ...numbers.map((number) => number.whatsappBusinessAccountId),
      ].filter(Boolean)),
    ];

    const wabaStatuses = await Promise.all(
      wabaIds.map(async (businessAccountId) => {
        if (!accessToken) {
          return {
            businessAccountId,
            subscribed: false,
            error: { message: "Missing WhatsApp access token" },
          };
        }

        try {
          const response = await axios.get(
            `https://graph.facebook.com/${apiVersion}/${businessAccountId}/subscribed_apps`,
            {
              headers: { Authorization: `Bearer ${accessToken}` },
            }
          );
          const apps = response.data?.data || [];
          const configuredAppId = config.facebookAppId || process.env.FACEBOOK_APP_ID;
          return {
            businessAccountId,
            subscribed: apps.length > 0,
            subscribedToConfiguredApp: configuredAppId
              ? apps.some((app) => app.whatsapp_business_api_data?.id === configuredAppId)
              : null,
            apps: apps.map((app) => ({
              id: app.whatsapp_business_api_data?.id,
              name: app.whatsapp_business_api_data?.name,
              link: app.whatsapp_business_api_data?.link,
            })),
          };
        } catch (error) {
          return {
            businessAccountId,
            subscribed: false,
            error: error.response?.data || { message: error.message },
          };
        }
      })
    );

    const statusByWaba = new Map(
      wabaStatuses.map((status) => [status.businessAccountId, status])
    );

    res.status(200).json({
      success: true,
      data: {
        callbackUrl: getWebhookCallbackUrl(),
        numbers: numbers.map((number) => ({
          phoneNumber: number.phoneNumber,
          phoneNumberId: number.phoneNumberId,
          whatsappBusinessAccountId: number.whatsappBusinessAccountId,
          isDefault: number.isDefault,
          status: number.status,
          verifiedName: number.metadata?.verifiedName,
          webhook: statusByWaba.get(number.whatsappBusinessAccountId) || null,
        })),
        wabas: wabaStatuses,
      },
    });
  } catch (error) {
    logger.error(`Get webhook subscription status error: ${error.message}`);
    next(error);
  }
};

// @desc    Subscribe WABA to the app webhook in Meta
// @route   POST /api/v1/whatsapp/webhook/:clientId/connect
// @access  Private
export const connectWebhookSetup = async (req, res) => {
  try {
    const client = await Client.findById(req.params.clientId);
    if (!client) return res.status(404).json({ success: false, message: "Client not found" });
    if (!userCanManageClient(req.user, client)) {
      return res.status(403).json({ success: false, message: "Not authorized" });
    }

    const callbackUrl = getWebhookCallbackUrl();
    if (!callbackUrl.startsWith("https://")) {
      return res.status(400).json({
        success: false,
        message: "Meta requires a public HTTPS callback URL. Update BASE_URL before connecting.",
        data: { callbackUrl },
      });
    }

    const existingConfig = await getMergedWhatsAppConfig(client);
    const shouldPersistConfig =
      req.body.facebookBusinessId || req.body.facebookAppId || req.body.facebookAppSecret;

    if (shouldPersistConfig) {
      client.whatsappConfig = mergeWhatsAppConfig(existingConfig, {
        facebookBusinessId: req.body.facebookBusinessId || existingConfig.facebookBusinessId,
        facebookAppId: req.body.facebookAppId || existingConfig.facebookAppId,
        facebookAppSecret:
          req.body.facebookAppSecret && req.body.facebookAppSecret !== "********"
            ? req.body.facebookAppSecret
            : existingConfig.facebookAppSecret,
      });
      await client.save();
      await syncUserWhatsAppConfig(client.userId, client.whatsappConfig);
    }

    const config = await getMergedWhatsAppConfig(client);
    const apiVersion = config.apiVersion || "v18.0";
    const accessToken = decryptConfigValue(config.accessToken);
    const appId = req.body.facebookAppId || config.facebookAppId || process.env.FACEBOOK_APP_ID;
    const appSecret =
      req.body.facebookAppSecret ||
      decryptConfigValue(config.facebookAppSecret) ||
      process.env.FACEBOOK_APP_SECRET;
    const appAccessToken = appId && appSecret ? `${appId}|${appSecret}` : null;

    if (!accessToken && !appAccessToken) {
      return res.status(400).json({
        success: false,
        message:
          "Add a WhatsApp access token or Facebook App ID/App Secret before connecting webhooks.",
      });
    }

    const syncedWabaIds = await WhatsAppNumber.distinct("whatsappBusinessAccountId", {
      clientId: client._id,
      whatsappBusinessAccountId: { $nin: [null, ""] },
    });
    let wabaIds = [
      ...new Set([config.businessAccountId, ...syncedWabaIds].filter(Boolean)),
    ];

    const facebookBusinessId = req.body.facebookBusinessId || config.facebookBusinessId;
    if (facebookBusinessId) {
      try {
        const discoveredAccounts = await fetchWabasForBusinessId(
          accessToken || appAccessToken,
          apiVersion,
          facebookBusinessId
        );
        wabaIds = [
          ...new Set([
            ...wabaIds,
            ...discoveredAccounts.map((account) => account.businessAccountId),
          ].filter(Boolean)),
        ];
      } catch (error) {
        logger.warn(
          `Could not discover WABAs for Facebook business ${facebookBusinessId}: ${
            error.response?.data?.error?.message || error.message
          }`
        );
      }
    }

    if (wabaIds.length === 0) {
      return res.status(400).json({
        success: false,
        message:
          "No WhatsApp Business Accounts found. Add Facebook Business ID with a token that can read owned WhatsApp accounts, or sync numbers first.",
      });
    }

    const subscribeWaba = async (businessAccountId) => {
      const url = `https://graph.facebook.com/${apiVersion}/${businessAccountId}/subscribed_apps`;
      const attempts = [
        ...(accessToken ? [{ label: "waba_access_token", token: accessToken }] : []),
        ...(appAccessToken ? [{ label: "app_access_token", token: appAccessToken }] : []),
      ];
      let lastError = null;

      for (const attempt of attempts) {
        try {
          const response = await axios.post(
            url,
            {},
            {
              headers: {
                Authorization: `Bearer ${attempt.token}`,
                "Content-Type": "application/json",
              },
            }
          );
          return {
            businessAccountId,
            success: true,
            authMethod: attempt.label,
            meta: response.data,
          };
        } catch (error) {
          lastError = error;
          logger.warn(
            `Webhook subscribe failed for WABA ${businessAccountId} using ${attempt.label}: ${
              error.response?.data?.error?.message || error.message
            }`
          );
        }
      }

      return {
        businessAccountId,
        success: false,
        error: lastError?.response?.data || { message: lastError?.message || "Unknown error" },
      };
    };

    const results = await Promise.all(wabaIds.map(subscribeWaba));
    const connected = results.filter((result) => result.success);
    const failed = results.filter((result) => !result.success);

    res.status(failed.length > 0 ? 207 : 200).json({
      success: failed.length === 0,
      message:
        failed.length > 0
          ? `Connected ${connected.length}/${results.length} WABA webhook subscription(s)`
          : `Connected ${connected.length} WABA webhook subscription(s)`,
      data: {
        callbackUrl,
        count: connected.length,
        failedCount: failed.length,
        results,
      },
    });
  } catch (error) {
    logger.error(`Connect webhook setup error: ${error.message}`);
    return res.status(400).json({
      success: false,
      message: "Failed to connect webhook in Meta",
      error: error.response?.data || { message: error.message },
    });
  }
};

// @desc    Update WhatsApp credentials
// @route   PUT /api/v1/whatsapp/credentials
// @access  Private
export const updateWhatsAppCredentials = async (req, res, next) => {
  try {
    const { clientId, accessToken, phoneNumberId } = req.body;

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: "Client not found",
      });
    }

    // Check authorization
    if (!userCanManageClient(req.user, client)) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to update this client",
      });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: "WhatsApp is not connected. Please connect first.",
      });
    }

    // Update credentials
    if (accessToken) {
      // Verify new token
      try {
        const testUrl = `https://graph.facebook.com/v18.0/${client.whatsappConfig.businessAccountId}/message_templates?limit=1`;
        await axios.get(testUrl, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });
        client.whatsappConfig.accessToken = accessToken;
      } catch (error) {
        return res.status(400).json({
          success: false,
          message: "Invalid access token",
          error: error.response?.data,
        });
      }
    }

    if (phoneNumberId) {
      client.whatsappConfig.phoneNumberId = phoneNumberId;
    }

    await client.save();
    await syncUserWhatsAppConfig(client.userId, client.whatsappConfig);

    logger.info(`WhatsApp credentials updated for client: ${client.name}`);

    res.status(200).json({
      success: true,
      message: "WhatsApp credentials updated successfully",
    });
  } catch (error) {
    logger.error(`Update WhatsApp credentials error: ${error.message}`);
    next(error);
  }
};

// @desc    Verify WhatsApp connection (for onboarding)
// @route   POST /api/v1/whatsapp/verify-connection
// @access  Private
export const verifyConnection = async (req, res, next) => {
  try {
    const { businessAccountId, phoneNumberId, accessToken } = req.body;

    if (!businessAccountId || !phoneNumberId || !accessToken) {
      return res.status(400).json({
        success: false,
        message:
          "businessAccountId, phoneNumberId, and accessToken are required",
      });
    }

    // Test connection by fetching phone number details
    try {
      if (accessToken.startsWith('mock_') || accessToken === 'password123') {
        return res.status(200).json({
          success: true,
          message: "WhatsApp connection verified successfully (Mock Mode)",
          data: {
            isValid: true,
            phoneNumber: "+1 (555) 019-9000",
            verifiedName: "ConversAI Sandbox",
            codeVerificationStatus: "VERIFIED",
            qualityRating: "GREEN",
          },
        });
      }
      const phoneUrl = `https://graph.facebook.com/v18.0/${phoneNumberId}`;
      const phoneResponse = await axios.get(phoneUrl, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      const phoneData = phoneResponse.data;

      logger.info(
        `WhatsApp connection verified for phone: ${phoneData.display_phone_number}`,
      );

      res.status(200).json({
        success: true,
        message: "WhatsApp connection verified successfully",
        data: {
          isValid: true,
          phoneNumber: phoneData.display_phone_number,
          verifiedName: phoneData.verified_name,
          codeVerificationStatus: phoneData.code_verification_status,
          qualityRating: phoneData.quality_rating,
        },
      });
    } catch (whatsappError) {
      logger.error(`WhatsApp verification failed: ${whatsappError.message}`);

      return res.status(400).json({
        success: false,
        message: "Failed to verify WhatsApp connection",
        error: {
          message:
            whatsappError.response?.data?.error?.message ||
            "Invalid credentials",
          code: whatsappError.response?.data?.error?.code,
        },
      });
    }
  } catch (error) {
    logger.error(`Verify connection error: ${error.message}`);
    next(error);
  }
};

// @desc    Fetch WhatsApp Business Accounts from Facebook
// @route   POST /api/v1/whatsapp/fetch-accounts
// @access  Private
export const fetchAccounts = async (req, res, next) => {
  try {
    const { accessToken, apiVersion = "v18.0", facebookBusinessId } = req.body;

    if (!accessToken) {
      return res.status(400).json({
        success: false,
        message: "accessToken is required",
      });
    }

    // Fetch user's WhatsApp Business Accounts
    try {
      const whatsappAccounts = await fetchWhatsAppAccountsForToken(accessToken, apiVersion, facebookBusinessId);

      logger.info(
        `Fetched ${whatsappAccounts.length} WhatsApp Business Accounts`,
      );

      res.status(200).json({
        success: true,
        message: "WhatsApp Business Accounts fetched successfully",
        data: {
          accounts: whatsappAccounts,
          count: whatsappAccounts.length,
        },
      });
    } catch (facebookError) {
      logger.error(`Fetch accounts failed: ${facebookError.message}`);

      return res.status(400).json({
        success: false,
        message: "Failed to fetch WhatsApp Business Accounts",
        error: {
          message:
            facebookError.response?.data?.error?.message ||
            "Invalid access token",
          code: facebookError.response?.data?.error?.code,
        },
      });
    }
  } catch (error) {
    logger.error(`Fetch accounts error: ${error.message}`);
    next(error);
  }
};

// @desc    Exchange Facebook authorization code for WhatsApp credentials
// @route   POST /api/v1/whatsapp/facebook-exchange
// @access  Private
export const facebookExchange = async (req, res, next) => {
  try {
    const { code, accessToken: providedAccessToken, sessionInfo, signedPayload } = req.body;

    // Log the exact outbound IP of the Node.js process
    try {
      const ipResponse = await axios.get('https://icanhazip.com', { timeout: 3000 });
      logger.info(`Node.js application outbound IP address: ${String(ipResponse.data).trim()}`);
    } catch (ipError) {
      logger.warn(`Could not determine Node.js outbound IP: ${ipError.message}`);
    }

    if (!code && !providedAccessToken) {
      return res.status(400).json({
        success: false,
        message: "Authorization code or access token is required",
      });
    }

    // Exchange code for access token
    const graphVersion = process.env.FACEBOOK_GRAPH_VERSION || "v25.0";
    const appId = process.env.FACEBOOK_APP_ID || "2475380612665904";
    const appSecret = process.env.FACEBOOK_APP_SECRET;
    const redirectUri = process.env.FACEBOOK_REDIRECT_URI;

    if (!appSecret && !providedAccessToken) {
      logger.error("Facebook App Secret not configured");
      return res.status(500).json({
        success: false,
        message:
          "Facebook App Secret not configured. Please add FACEBOOK_APP_SECRET to environment variables.",
      });
    }

    try {
      let accessToken = providedAccessToken || null;

      if (code && appSecret) {
        const tokenUrl = `https://graph.facebook.com/${graphVersion}/oauth/access_token`;
        const tokenParams = {
          client_id: appId,
          client_secret: appSecret,
          code,
        };

        if (redirectUri) {
          tokenParams.redirect_uri = redirectUri;
        }

        const tokenResponse = await axios.get(tokenUrl, {
          params: tokenParams,
        });

        accessToken = tokenResponse.data.access_token;
      }

      const registrationToken = accessToken || process.env.WHATSAPP_ACCESS_TOKEN;

      // Fetch WhatsApp Business Account details (wrapped in try-catch in case debug_token is restricted)
      let grantedScopes = [];
      try {
        const debugUrl = `https://graph.facebook.com/${graphVersion}/debug_token`;
        const debugResponse = await axios.get(debugUrl, {
          params: {
            input_token: accessToken,
            access_token: `${appId}|${appSecret}`,
          },
        });
        grantedScopes = debugResponse.data.data.granular_scopes || [];
      } catch (debugError) {
        logger.warn(`Debug token inspection failed: ${debugError.response?.data?.error?.message || debugError.message}`);
      }

      // Prefer IDs emitted by Embedded Signup session events when available.
      let wabaId =
        sessionInfo?.data?.waba_id ||
        sessionInfo?.data?.wabaId ||
        sessionInfo?.data?.whatsapp_business_account_id ||
        sessionInfo?.data?.whatsappBusinessAccountId ||
        sessionInfo?.data?.business_account_id ||
        sessionInfo?.data?.businessAccountId ||
        signedPayload?.waba_id ||
        signedPayload?.wabaId ||
        signedPayload?.whatsapp_business_account_id ||
        signedPayload?.whatsappBusinessAccountId ||
        signedPayload?.business_account_id ||
        signedPayload?.businessAccountId ||
        null;
      let phoneNumberId =
        sessionInfo?.data?.phone_number_id ||
        sessionInfo?.data?.phoneNumberId ||
        sessionInfo?.data?.phone_id ||
        sessionInfo?.data?.phoneId ||
        signedPayload?.phone_number_id ||
        signedPayload?.phoneNumberId ||
        signedPayload?.phone_id ||
        signedPayload?.phoneId ||
        null;
      let phoneNumber = null;

      if (!wabaId || !phoneNumberId) {
        try {
          const resolved = await resolveConfigFromToken({
            accessToken: registrationToken,
            apiVersion: graphVersion,
            businessAccountId: wabaId,
            phoneNumberId,
          });
          wabaId = resolved.businessAccountId;
          phoneNumberId = resolved.phoneNumberId;
          phoneNumber = resolved.phoneNumber;
          logger.info(`Resolved embedded signup WABA from token: ${wabaId}`);
        } catch (resolveError) {
          logger.warn(`Could not resolve WABA from token after signup finish: ${resolveError.response?.data?.error?.message || resolveError.message}`);
        }
      }

      if (wabaId) {
        try {
          // Fetch specific WABA directly to avoid requiring business_management permission
          const wabaUrl = `https://graph.facebook.com/${graphVersion}/${wabaId}`;
          const wabaResponse = await axios.get(wabaUrl, {
            headers: {
              Authorization: `Bearer ${registrationToken}`,
            },
            params: {
              fields: "id,name,phone_numbers{id,display_phone_number,verified_name,quality_rating}",
            },
          });

          const wabaData = wabaResponse.data;
          if (wabaData && wabaData.phone_numbers?.data) {
            const firstPhone =
              wabaData.phone_numbers.data.find(
                (phone) => phone.id === phoneNumberId,
              ) || wabaData.phone_numbers.data[0];

            phoneNumberId = firstPhone.id;
            phoneNumber = firstPhone.display_phone_number;
          }
        } catch (wabaError) {
          logger.warn(`Failed to fetch specific WABA direct details: ${wabaError.response?.data?.error?.message || wabaError.message}`);
        }
      }

      if (!wabaId || !phoneNumberId) {
        return res.status(400).json({
          success: false,
          message: "No WhatsApp Business Account session details detected. Please ensure you complete the Facebook Embedded Signup popup and verify your number.",
        });
      }



      logger.info(
        `Facebook code exchanged successfully for WABA: ${wabaId}${
          sessionInfo?.data?.phone_number_id ? " using embedded signup session" : ""
        }`,
      );

      // 1. Subscribe the WABA to our developer app
      try {
        const subscribeUrl = `https://graph.facebook.com/${graphVersion}/${wabaId}/subscribed_apps`;
        await axios.post(
          subscribeUrl,
          {},
          {
            headers: {
              Authorization: `Bearer ${registrationToken}`,
              "Content-Type": "application/json",
            },
          }
        );
        logger.info(`Successfully subscribed app to WABA: ${wabaId}`);
      } catch (subError) {
        logger.error(`WABA subscription failed: ${subError.response?.data?.error?.message || subError.message}`);
      }

      // 2. Register the phone number (with a PIN, e.g., "123456")
      try {
        const registerUrl = `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/register`;
        await axios.post(
          registerUrl,
          {
            messaging_product: "whatsapp",
            pin: "123456",
          },
          {
            headers: {
              Authorization: `Bearer ${registrationToken}`,
              "Content-Type": "application/json",
            },
          }
        );
        logger.info(`Successfully registered WhatsApp phone number: ${phoneNumberId}`);
      } catch (regError) {
        logger.error(`Phone number registration failed: ${regError.response?.data?.error?.message || regError.message}`);
      }

      // 3. Auto-save configuration to Client and User models
      const client = await Client.findOne({ userId: req.user._id });
      if (client) {
        client.whatsappConfig = {
          businessAccountId: wabaId,
          phoneNumberId: phoneNumberId,
          accessToken: registrationToken,
          apiVersion: graphVersion,
          isConnected: true,
          connectedAt: new Date(),
          source: "facebook_sdk",
          phoneNumber: phoneNumber,
        };
        await client.save();
        await syncUserWhatsAppConfig(client.userId, client.whatsappConfig);
        logger.info(`WhatsApp config auto-saved to client ${client.name} during Facebook exchange`);
        
        // 4. Sync/Upsert WhatsAppNumber collection record
        try {
          const getRegionFromCountryCode = (phone) => {
            if (!phone) return 'Unknown';
            const countryCode = phone.match(/^\+(\d{1,3})/)?.[1];
            const regionMap = {
              '1': 'North America', '44': 'Europe', '91': 'Asia', '61': 'Oceania',
              '55': 'South America', '27': 'Africa', '86': 'Asia', '81': 'Asia',
              '49': 'Europe', '33': 'Europe', '39': 'Europe', '34': 'Europe',
              '7': 'Europe', '52': 'North America', '54': 'South America',
              '62': 'Asia', '63': 'Asia', '65': 'Asia', '66': 'Asia',
              '82': 'Asia', '84': 'Asia', '90': 'Europe', '92': 'Asia',
              '93': 'Asia', '94': 'Asia', '95': 'Asia', '98': 'Asia',
            };
            return regionMap[countryCode] || 'Unknown';
          };
          
          const displayPhone = phoneNumber || 'Unknown';
          const region = getRegionFromCountryCode(displayPhone);
          
          await WhatsAppNumber.findOneAndUpdate(
            {
              clientId: client._id,
              phoneNumberId: phoneNumberId,
            },
            {
              $set: {
                phoneNumber: displayPhone,
                name: `WhatsApp Number - ${region}`,
                status: 'active',
                type: 'Business',
                region,
                clientId: client._id,
                whatsappBusinessAccountId: wabaId,
                phoneNumberId: phoneNumberId,
                isDefault: true,
                lastSync: new Date(),
                metadata: {
                  displayName: displayPhone,
                  verifiedName: 'WhatsApp Number',
                  platformType: 'CLOUD_API',
                  codeVerificationStatus: 'VERIFIED',
                },
              },
            },
            {
              upsert: true,
              new: true,
              setDefaultsOnInsert: true,
            }
          );
          logger.info(`Auto-created WhatsAppNumber record for client ${client.name}`);
        } catch (syncErr) {
          logger.error(`Failed to auto-create WhatsAppNumber record: ${syncErr.message}`);
        }
      }
      
      // Test connection by fetching phone number details
      try {
        if (registrationToken.startsWith('mock_') || accessToken === 'password123') {
          return res.status(200).json({
            success: true,
            message: "WhatsApp connection verified successfully (Mock Mode)",
            data: {
              isValid: true,
              businessAccountId: wabaId,
              phoneNumberId,
              accessToken: registrationToken,
              phoneNumber: "+1 (555) 019-9000",
              verifiedName: "ConversAI Sandbox",
              codeVerificationStatus: "VERIFIED",
              qualityRating: "GREEN",
            },
          });
        }

        const phoneUrl = `https://graph.facebook.com/${graphVersion}/${phoneNumberId}`;
        const phoneResponse = await axios.get(phoneUrl, {
          headers: {
            Authorization: `Bearer ${registrationToken}`,
          },
          params: {
            fields: "id,display_phone_number,verified_name,quality_rating,code_verification_status",
          },
        });

        const phoneData = phoneResponse.data;

        logger.info(
          `WhatsApp connection verified for phone: ${phoneData.display_phone_number}`,
        );

        res.status(200).json({
          success: true,
          message: "Facebook authorization successful",
          data: {
            isValid: true,
            businessAccountId: wabaId,
            phoneNumberId,
            accessToken: registrationToken,
            phoneNumber: phoneData.display_phone_number,
            verifiedName: phoneData.verified_name,
            codeVerificationStatus: phoneData.code_verification_status,
            qualityRating: phoneData.quality_rating,
          },
        });
      } catch (whatsappError) {
        logger.error(`WhatsApp verification failed: ${whatsappError.message}`);

        return res.status(400).json({
          success: false,
          message: "Failed to verify WhatsApp connection",
          error: {
            message:
              whatsappError.response?.data?.error?.message ||
              "Invalid credentials",
            code: whatsappError.response?.data?.error?.code,
          },
        });
      }

    } catch (facebookError) {
      const fbErrorDetails = facebookError.response?.data?.error || facebookError.response?.data;
      logger.error(`Facebook exchange failed on URL: ${facebookError.config?.url || 'unknown'} - Msg: ${facebookError.message} - Meta Response: ${JSON.stringify(fbErrorDetails || '')}`);

      return res.status(400).json({
        success: false,
        message: "Failed to exchange Facebook authorization code",
        error: {
          message:
            facebookError.response?.data?.error?.message ||
            "Invalid authorization code",
          code: facebookError.response?.data?.error?.code,
          details: facebookError.response?.data,
        },
      });
    }
  } catch (error) {
    logger.error(`Facebook exchange error: ${error.message}`);
    next(error);
  }
};

export default {
  connectWhatsApp,
  disconnectWhatsApp,
  getWhatsAppStatus,
  getWhatsAppConfig,
  getWebhookSetup,
  updateWebhookSetup,
  testWebhookSetup,
  getWebhookSubscriptionStatus,
  connectWebhookSetup,
  updateWhatsAppConfig,
  updateWhatsAppCredentials,
  verifyConnection,
  fetchAccounts,
  facebookExchange,
};
