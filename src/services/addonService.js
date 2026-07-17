import AddonEntitlement from '../models/AddonEntitlement.js';
import Client from '../models/Client.js';
import { debitWallet, fromPaise, getOrCreateWallet } from './walletService.js';
import { grantAITokens } from './aiTokenService.js';

export const ADDON_KEYS = {
  AI_ASSISTANCE: 'ai_assistance',
  ODOO_ERP: 'odoo_erp',
  TELEGRAM_MARKETING: 'telegram_marketing',
};

export const ADDON_CATALOG = [
  {
    key: ADDON_KEYS.AI_ASSISTANCE,
    name: 'AI Assistance',
    description: 'AI assistant, drafting, summaries, template writing, and flow suggestions.',
    type: 'paid',
    pricePaise: 99900,
    currency: 'INR',
    billingCycle: 'monthly',
    includedTokens: 1000000,
    managePath: '/admin/ai',
    features: ['AI assistant', 'Template writer', 'Message drafting', 'Flow suggestions'],
  },
  {
    key: ADDON_KEYS.ODOO_ERP,
    name: 'Odoo ERP',
    description: 'Connect Odoo ERP and create leads from WhatsApp automation.',
    type: 'free',
    pricePaise: 0,
    currency: 'INR',
    billingCycle: 'free',
    managePath: '/admin/integrations/odoo',
    features: ['Lead creation', 'Connection testing', 'Freight workflow support'],
  },
  {
    key: ADDON_KEYS.TELEGRAM_MARKETING,
    name: 'Telegram Marketing',
    description: 'Run Telegram bot marketing, broadcasts, automation, and subscriber engagement from ConversAI.',
    type: 'free',
    pricePaise: 0,
    currency: 'INR',
    billingCycle: 'free',
    managePath: '/admin/integrations/telegram',
    features: [
      'Bot connection',
      'Broadcast campaigns',
      'Subscriber segments',
      'Automation and replies',
      'Channel/group engagement',
      'Campaign analytics',
    ],
  },
];

export const getAddonDefinition = (addonKey) =>
  ADDON_CATALOG.find((addon) => addon.key === addonKey);

export const isEntitlementActive = (entitlement) => {
  if (!entitlement || entitlement.status !== 'active') return false;
  if (!entitlement.expiresAt) return true;
  return new Date(entitlement.expiresAt) > new Date();
};

export const expireIfNeeded = async (entitlement) => {
  if (
    entitlement &&
    entitlement.status === 'active' &&
    entitlement.expiresAt &&
    new Date(entitlement.expiresAt) <= new Date()
  ) {
    entitlement.status = 'expired';
    await entitlement.save();
  }
  return entitlement;
};

export const getClientForUser = async (req, clientId) => {
  const resolvedClientId = clientId || req.client?._id || req.user?.clientId;
  const client = await Client.findById(resolvedClientId);
  if (!client) {
    const error = new Error('Client not found');
    error.statusCode = 404;
    throw error;
  }

  if (
    !['admin', 'super-admin'].includes(req.user.role) &&
    client.userId.toString() !== req.user._id.toString()
  ) {
    const error = new Error('Not authorized for this client');
    error.statusCode = 403;
    throw error;
  }

  return client;
};

export const listEntitlements = async (clientId) => {
  const entitlements = await AddonEntitlement.find({ clientId }).sort({ addonKey: 1 });
  await Promise.all(entitlements.map((entitlement) => expireIfNeeded(entitlement)));
  return AddonEntitlement.find({ clientId }).sort({ addonKey: 1 });
};

export const hasAddon = async (clientId, addonKey) => {
  const entitlement = await expireIfNeeded(
    await AddonEntitlement.findOne({ clientId, addonKey })
  );
  return isEntitlementActive(entitlement);
};

export const buildAddonRequiredPayload = (addonKey) => ({
  success: false,
  code: 'ADDON_REQUIRED',
  addonKey,
  message: 'Activate this add-on to use this feature',
});

export const buildAITokensRequiredPayload = () => ({
  success: false,
  code: 'AI_TOKENS_REQUIRED',
  addonKey: ADDON_KEYS.AI_ASSISTANCE,
  message: 'AI token balance is exhausted. Add AI tokens to continue.',
});

export const activateAddon = async ({ clientId, addonKey, userId }) => {
  const definition = getAddonDefinition(addonKey);
  if (!definition) {
    const error = new Error('Add-on not found');
    error.statusCode = 404;
    throw error;
  }

  let entitlement = await AddonEntitlement.findOne({ clientId, addonKey });
  entitlement = await expireIfNeeded(entitlement);

  if (isEntitlementActive(entitlement)) {
    return { entitlement, alreadyActive: true, wallet: await getOrCreateWallet(clientId) };
  }

  const now = new Date();
  const canReactivateWithoutCharge =
    entitlement &&
    definition.type === 'paid' &&
    entitlement.lastPaymentTransactionId &&
    entitlement.expiresAt &&
    new Date(entitlement.expiresAt) > now;
  const expiresAt =
    canReactivateWithoutCharge
      ? entitlement.expiresAt
      : definition.billingCycle === 'monthly'
      ? new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
      : null;
  let paymentTransaction = null;
  let tokenGrant = null;
  let wallet = await getOrCreateWallet(clientId);
  const metadata = entitlement?.metadata || {};

  if (definition.type === 'paid' && definition.pricePaise > 0 && !canReactivateWithoutCharge) {
    const debit = await debitWallet({
      clientId,
      amountPaise: definition.pricePaise,
      referenceType: 'addon',
      referenceId: `${addonKey}:${now.getTime()}`,
      description: `${definition.name} add-on activation`,
      metadata: {
        addonKey,
        userId,
        billingCycle: definition.billingCycle,
        price: fromPaise(definition.pricePaise),
      },
    });
    wallet = debit.wallet;
    paymentTransaction = debit.transaction;
  }

  if (!entitlement) {
    entitlement = new AddonEntitlement({ clientId, addonKey });
  }

  if (
    definition.key === ADDON_KEYS.AI_ASSISTANCE &&
    definition.includedTokens > 0 &&
    !metadata.includedTokensGranted
  ) {
    tokenGrant = await grantAITokens({
      clientId,
      tokens: definition.includedTokens,
      reason: `${definition.name} first activation included tokens`,
      referenceType: 'addon_activation',
      referenceId: paymentTransaction?._id?.toString() || `${addonKey}:${now.getTime()}`,
      metadata: {
        addonKey,
        userId,
        includedWithAddon: true,
      },
    });
  }

  entitlement.status = 'active';
  entitlement.pricePaise = definition.pricePaise;
  entitlement.currency = definition.currency;
  entitlement.billingCycle = definition.billingCycle;
  entitlement.activatedAt = now;
  entitlement.expiresAt = expiresAt;
  entitlement.lastPaymentTransactionId =
    paymentTransaction?._id || entitlement.lastPaymentTransactionId || null;
  entitlement.metadata = {
    ...metadata,
    activatedBy: userId?.toString?.() || userId,
    addonName: definition.name,
    ...(canReactivateWithoutCharge ? { reactivatedWithoutChargeAt: now } : {}),
    ...(tokenGrant
      ? {
          includedTokensGranted: true,
          includedTokens: definition.includedTokens,
          includedTokensTransactionId: tokenGrant.transaction._id.toString(),
        }
      : {}),
  };
  await entitlement.save();

  return { entitlement, wallet, transaction: paymentTransaction, tokenGrant, alreadyActive: false };
};

export const cancelAddon = async ({ clientId, addonKey }) => {
  const entitlement = await AddonEntitlement.findOne({ clientId, addonKey });
  if (!entitlement) {
    const error = new Error('Add-on entitlement not found');
    error.statusCode = 404;
    throw error;
  }
  entitlement.status = 'cancelled';
  await entitlement.save();
  return entitlement;
};

export const requireAddon = (addonKey) => async (req, res, next) => {
  try {
    const clientId = req.body.clientId || req.query.clientId || req.client?._id || req.user?.clientId;
    if (!clientId || !(await hasAddon(clientId, addonKey))) {
      return res.status(403).json(buildAddonRequiredPayload(addonKey));
    }
    return next();
  } catch (error) {
    return next(error);
  }
};

export const activateAddonWithPayment = async ({ clientId, addonKey, userId, transactionId, paymentMethod = 'razorpay' }) => {
  const definition = ADDON_CATALOG.find((item) => item.key === addonKey);
  if (!definition) {
    const error = new Error('Add-on not found in catalog');
    error.statusCode = 404;
    throw error;
  }

  let entitlement = await AddonEntitlement.findOne({ clientId, addonKey });
  entitlement = await expireIfNeeded(entitlement);

  if (isEntitlementActive(entitlement)) {
    return { entitlement, alreadyActive: true };
  }

  const now = new Date();
  const expiresAt =
    definition.billingCycle === 'monthly'
      ? new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
      : null;

  let tokenGrant = null;
  const metadata = entitlement?.metadata || {};

  if (!entitlement) {
    entitlement = new AddonEntitlement({ clientId, addonKey });
  }

  if (
    definition.key === ADDON_KEYS.AI_ASSISTANCE &&
    definition.includedTokens > 0 &&
    !metadata.includedTokensGranted
  ) {
    tokenGrant = await grantAITokens({
      clientId,
      tokens: definition.includedTokens,
      reason: `${definition.name} first activation included tokens`,
      referenceType: 'addon_activation',
      referenceId: transactionId || `${addonKey}:${now.getTime()}`,
      metadata: {
        addonKey,
        userId,
        includedWithAddon: true,
      },
    });
  }

  entitlement.status = 'active';
  entitlement.pricePaise = definition.pricePaise;
  entitlement.currency = definition.currency;
  entitlement.billingCycle = definition.billingCycle;
  entitlement.activatedAt = now;
  entitlement.expiresAt = expiresAt;
  entitlement.lastPaymentTransactionId = transactionId || null;
  entitlement.metadata = {
    ...metadata,
    activatedBy: userId?.toString?.() || userId,
    addonName: definition.name,
    paymentMethod,
    isDirectPaid: true,
    ...(tokenGrant
      ? {
          includedTokensGranted: true,
          includedTokens: definition.includedTokens,
          includedTokensTransactionId: tokenGrant.transaction._id.toString(),
        }
      : {}),
  };
  await entitlement.save();

  return { entitlement, tokenGrant, alreadyActive: false };
};

