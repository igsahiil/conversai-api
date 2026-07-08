import express from "express";
import {
  connectWhatsApp,
  disconnectWhatsApp,
  getWhatsAppConfig,
  getWhatsAppStatus,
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
} from "../controllers/whatsappController.js";
import { protectOrApiKey } from "../middleware/auth.js";
import { validate } from "../middleware/validator.js";

const router = express.Router();

// Protect all routes
router.use(protectOrApiKey);

// Exchange Facebook authorization code for WhatsApp credentials
router.post("/facebook-exchange", validate, facebookExchange);

// Verify WhatsApp connection (for onboarding)
router.post("/verify-connection", validate, verifyConnection);

// Fetch WhatsApp Business Accounts from Facebook
router.post("/fetch-accounts", validate, fetchAccounts);

// Connect WhatsApp Business API
router.post("/connect", validate, connectWhatsApp);

// Disconnect WhatsApp Business API
router.post("/disconnect", validate, disconnectWhatsApp);

// Get/update WhatsApp configuration for settings page
router.get("/config/:clientId", validate, getWhatsAppConfig);
router.put("/config/:clientId", validate, updateWhatsAppConfig);
router.get("/webhook/:clientId", validate, getWebhookSetup);
router.put("/webhook/:clientId", validate, updateWebhookSetup);
router.post("/webhook/:clientId/test", validate, testWebhookSetup);
router.get("/webhook/:clientId/status", validate, getWebhookSubscriptionStatus);
router.post("/webhook/:clientId/connect", validate, connectWebhookSetup);

// Get WhatsApp connection status
router.get("/status/:clientId", validate, getWhatsAppStatus);

// Update WhatsApp credentials
router.put("/credentials", validate, updateWhatsAppCredentials);

export default router;
