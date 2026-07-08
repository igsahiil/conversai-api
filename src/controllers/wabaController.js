import Client from '../models/Client.js';
import logger from '../utils/logger.js';
import axios from 'axios';

const fetchAllPhoneNumbers = async ({ apiVersion, businessAccountId, accessToken }) => {
  const phoneNumbers = [];
  let url = `https://graph.facebook.com/${apiVersion}/${businessAccountId}/phone_numbers`;
  const params = {
    limit: 100,
    fields:
      'id,display_phone_number,verified_name,code_verification_status,quality_rating,platform_type,throughput,last_onboarded_time',
  };

  while (url) {
    const response = await axios.get(url, {
      params,
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    phoneNumbers.push(...(response.data.data || []));
    url = response.data.paging?.next || null;
  }

  return phoneNumbers;
};

// @desc    Get all WhatsApp Business Accounts for a client
// @route   GET /api/v1/waba/accounts?clientId=xxx
// @access  Private
export const getWABAAccounts = async (req, res, next) => {
  try {
    const { clientId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client',
        data: null,
      });
    }

    const whatsappCreds = client.getDecryptedWhatsAppCredentials();

    // Fetch WABA details from Facebook Graph API
    try {
      const wabaUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${whatsappCreds.businessAccountId}`;
      
      const response = await axios.get(wabaUrl, {
        params: {
          fields: 'id,name,currency,timezone_id,message_template_namespace,account_review_status,business_verification_status',
        },
        headers: {
          'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        },
      });

      res.status(200).json({
        success: true,
        data: {
          businessAccountId: response.data.id,
          name: response.data.name,
          currency: response.data.currency,
          timezone: response.data.timezone_id,
          templateNamespace: response.data.message_template_namespace,
          reviewStatus: response.data.account_review_status,
          verificationStatus: response.data.business_verification_status,
        },
      });
    } catch (error) {
      logger.error(`Failed to fetch WABA details: ${error.message}`);
      return res.status(error.response?.status || 500).json({
        success: false,
        message: 'Failed to fetch WhatsApp Business Account details',
        error: error.response?.data || error.message,
      });
    }
  } catch (error) {
    logger.error(`Get WABA accounts error: ${error.message}`);
    next(error);
  }
};

// @desc    Get all phone numbers for a WABA
// @route   GET /api/v1/waba/phone-numbers?clientId=xxx
// @access  Private
export const getPhoneNumbers = async (req, res, next) => {
  try {
    const { clientId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client',
        data: [],
      });
    }

    const whatsappCreds = client.getDecryptedWhatsAppCredentials();

    // Fetch phone numbers from Facebook Graph API
    try {
      const phoneNumbers = await fetchAllPhoneNumbers({
        apiVersion: whatsappCreds.apiVersion,
        businessAccountId: whatsappCreds.businessAccountId,
        accessToken: whatsappCreds.accessToken,
      });

      res.status(200).json({
        success: true,
        count: phoneNumbers.length,
        data: phoneNumbers.map(phone => ({
          id: phone.id,
          displayPhoneNumber: phone.display_phone_number,
          verifiedName: phone.verified_name,
          codeVerificationStatus: phone.code_verification_status,
          qualityRating: phone.quality_rating,
          platformType: phone.platform_type,
          throughput: phone.throughput,
          lastOnboardedTime: phone.last_onboarded_time,
          isCurrentNumber: phone.id === whatsappCreds.phoneNumberId,
        })),
      });
    } catch (error) {
      logger.error(`Failed to fetch phone numbers: ${error.message}`);
      return res.status(error.response?.status || 500).json({
        success: false,
        message: 'Failed to fetch phone numbers',
        error: error.response?.data || error.message,
      });
    }
  } catch (error) {
    logger.error(`Get phone numbers error: ${error.message}`);
    next(error);
  }
};

// @desc    Get specific phone number details
// @route   GET /api/v1/waba/phone-numbers/:phoneNumberId?clientId=xxx
// @access  Private
export const getPhoneNumberDetails = async (req, res, next) => {
  try {
    const { phoneNumberId } = req.params;
    const { clientId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client',
      });
    }

    const whatsappCreds = client.getDecryptedWhatsAppCredentials();

    // Fetch specific phone number details
    try {
      const phoneUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${phoneNumberId}`;
      
      const response = await axios.get(phoneUrl, {
        params: {
          fields: 'id,display_phone_number,verified_name,code_verification_status,quality_rating,platform_type,throughput,last_onboarded_time,account_mode,certificate,name_status,new_name_status,decision',
        },
        headers: {
          'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        },
      });

      res.status(200).json({
        success: true,
        data: {
          id: response.data.id,
          displayPhoneNumber: response.data.display_phone_number,
          verifiedName: response.data.verified_name,
          codeVerificationStatus: response.data.code_verification_status,
          qualityRating: response.data.quality_rating,
          platformType: response.data.platform_type,
          throughput: response.data.throughput,
          lastOnboardedTime: response.data.last_onboarded_time,
          accountMode: response.data.account_mode,
          certificate: response.data.certificate,
          nameStatus: response.data.name_status,
          newNameStatus: response.data.new_name_status,
          decision: response.data.decision,
          isCurrentNumber: response.data.id === whatsappCreds.phoneNumberId,
        },
      });
    } catch (error) {
      logger.error(`Failed to fetch phone number details: ${error.message}`);
      return res.status(error.response?.status || 500).json({
        success: false,
        message: 'Failed to fetch phone number details',
        error: error.response?.data || error.message,
      });
    }
  } catch (error) {
    logger.error(`Get phone number details error: ${error.message}`);
    next(error);
  }
};

// @desc    Get phone number analytics/insights
// @route   GET /api/v1/waba/phone-numbers/:phoneNumberId/analytics?clientId=xxx
// @access  Private
export const getPhoneNumberAnalytics = async (req, res, next) => {
  try {
    const { phoneNumberId } = req.params;
    const { clientId, start, end, granularity } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client',
      });
    }

    const whatsappCreds = client.getDecryptedWhatsAppCredentials();

    // Fetch analytics from Facebook Graph API
    try {
      const analyticsUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${phoneNumberId}`;
      
      const params = {
        fields: 'analytics.start(' + (start || Math.floor(Date.now() / 1000) - 86400 * 7) + ').end(' + (end || Math.floor(Date.now() / 1000)) + ').granularity(' + (granularity || 'DAY') + ')',
      };

      const response = await axios.get(analyticsUrl, {
        params,
        headers: {
          'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        },
      });

      res.status(200).json({
        success: true,
        data: response.data.analytics || {},
      });
    } catch (error) {
      logger.error(`Failed to fetch phone number analytics: ${error.message}`);
      return res.status(error.response?.status || 500).json({
        success: false,
        message: 'Failed to fetch phone number analytics',
        error: error.response?.data || error.message,
      });
    }
  } catch (error) {
    logger.error(`Get phone number analytics error: ${error.message}`);
    next(error);
  }
};

// @desc    Update phone number settings
// @route   PUT /api/v1/waba/phone-numbers/:phoneNumberId?clientId=xxx
// @access  Private
export const updatePhoneNumberSettings = async (req, res, next) => {
  try {
    const { phoneNumberId } = req.params;
    const { clientId } = req.query;
    const { verifiedName, about, address, description, email, websites, vertical } = req.body;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client',
      });
    }

    const whatsappCreds = client.getDecryptedWhatsAppCredentials();

    // Update phone number via Facebook Graph API
    try {
      const phoneUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${phoneNumberId}`;
      
      const updateData = {};
      if (verifiedName) updateData.verified_name = verifiedName;
      if (about) updateData.about = about;
      if (address) updateData.address = address;
      if (description) updateData.description = description;
      if (email) updateData.email = email;
      if (websites) updateData.websites = websites;
      if (vertical) updateData.vertical = vertical;

      const response = await axios.post(phoneUrl, updateData, {
        headers: {
          'Authorization': `Bearer ${whatsappCreds.accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      res.status(200).json({
        success: true,
        message: 'Phone number settings updated successfully',
        data: response.data,
      });
    } catch (error) {
      logger.error(`Failed to update phone number settings: ${error.message}`);
      return res.status(error.response?.status || 500).json({
        success: false,
        message: 'Failed to update phone number settings',
        error: error.response?.data || error.message,
      });
    }
  } catch (error) {
    logger.error(`Update phone number settings error: ${error.message}`);
    next(error);
  }
};

// @desc    Get business profile for a phone number
// @route   GET /api/v1/waba/phone-numbers/:phoneNumberId/business-profile?clientId=xxx
// @access  Private
export const getBusinessProfile = async (req, res, next) => {
  try {
    const { phoneNumberId } = req.params;
    const { clientId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client',
      });
    }

    const whatsappCreds = client.getDecryptedWhatsAppCredentials();

    // Fetch business profile
    try {
      const profileUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${phoneNumberId}/whatsapp_business_profile`;
      
      const response = await axios.get(profileUrl, {
        params: {
          fields: 'about,address,description,email,profile_picture_url,websites,vertical',
        },
        headers: {
          'Authorization': `Bearer ${whatsappCreds.accessToken}`,
        },
      });

      const profile = response.data.data?.[0] || {};

      res.status(200).json({
        success: true,
        data: profile,
      });
    } catch (error) {
      logger.error(`Failed to fetch business profile: ${error.message}`);
      return res.status(error.response?.status || 500).json({
        success: false,
        message: 'Failed to fetch business profile',
        error: error.response?.data || error.message,
      });
    }
  } catch (error) {
    logger.error(`Get business profile error: ${error.message}`);
    next(error);
  }
};

// @desc    Update business profile for a phone number
// @route   PUT /api/v1/waba/phone-numbers/:phoneNumberId/business-profile?clientId=xxx
// @access  Private
export const updateBusinessProfile = async (req, res, next) => {
  try {
    const { phoneNumberId } = req.params;
    const { clientId } = req.query;
    const { about, address, description, email, profilePictureUrl, websites, vertical } = req.body;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check if WhatsApp is connected
    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp Business API is not connected for this client',
      });
    }

    const whatsappCreds = client.getDecryptedWhatsAppCredentials();

    // Update business profile
    try {
      const profileUrl = `https://graph.facebook.com/${whatsappCreds.apiVersion}/${phoneNumberId}/whatsapp_business_profile`;
      
      const updateData = { messaging_product: 'whatsapp' };
      if (about !== undefined) updateData.about = about;
      if (address !== undefined) updateData.address = address;
      if (description !== undefined) updateData.description = description;
      if (email !== undefined) updateData.email = email;
      if (profilePictureUrl !== undefined) updateData.profile_picture_url = profilePictureUrl;
      if (websites !== undefined) updateData.websites = websites;
      if (vertical !== undefined) updateData.vertical = vertical;

      const response = await axios.post(profileUrl, updateData, {
        headers: {
          'Authorization': `Bearer ${whatsappCreds.accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      res.status(200).json({
        success: true,
        message: 'Business profile updated successfully',
        data: response.data,
      });
    } catch (error) {
      logger.error(`Failed to update business profile: ${error.message}`);
      return res.status(error.response?.status || 500).json({
        success: false,
        message: 'Failed to update business profile',
        error: error.response?.data || error.message,
      });
    }
  } catch (error) {
    logger.error(`Update business profile error: ${error.message}`);
    next(error);
  }
};

export default {
  getWABAAccounts,
  getPhoneNumbers,
  getPhoneNumberDetails,
  getPhoneNumberAnalytics,
  updatePhoneNumberSettings,
  getBusinessProfile,
  updateBusinessProfile,
};
