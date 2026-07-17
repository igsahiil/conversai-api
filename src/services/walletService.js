import Wallet from '../models/Wallet.js';
import WalletTransaction from '../models/WalletTransaction.js';
import MessageBillingRate from '../models/MessageBillingRate.js';
import MessageBillingEvent from '../models/MessageBillingEvent.js';
import Message from '../models/Message.js';
import Template from '../models/Template.js';
import Settings from '../models/Settings.js';
import { createNotification } from './notificationService.js';

export const INDIA_DEFAULT_RATES = [
  { category: 'MARKETING', metaRatePaise: 86, customerRatePaise: 109 },
  { category: 'UTILITY', metaRatePaise: 12, customerRatePaise: 15 },
  { category: 'AUTHENTICATION', metaRatePaise: 12, customerRatePaise: 15 },
  { category: 'SERVICE', metaRatePaise: 0, customerRatePaise: 0 },
];

export const toPaise = (amount) => Math.round(Number(amount || 0) * 100);
export const fromPaise = (paise) => Number((Number(paise || 0) / 100).toFixed(2));

export const ensureIndiaRates = async () => {
  for (const rate of INDIA_DEFAULT_RATES) {
    const existing = await MessageBillingRate.findOne({
      countryCode: 'IN',
      category: rate.category,
      isActive: true,
      effectiveTo: { $exists: false },
    });

    if (!existing) {
      await MessageBillingRate.create({
        countryCode: 'IN',
        currency: 'INR',
        ...rate,
        markupPaise: Math.max(0, rate.customerRatePaise - rate.metaRatePaise),
        metadata: {
          source: 'default_seed',
          note: 'Seeded India WhatsApp wallet billing rates',
        },
      });
    }
  }
};

export const getOrCreateWallet = async (clientId) => {
  let wallet = await Wallet.findOne({ clientId });
  if (!wallet) {
    wallet = await Wallet.create({ clientId, currency: 'INR' });
  }
  return wallet;
};

export const getCurrentRate = async (category, countryCode = 'IN') => {
  await ensureIndiaRates();
  const normalizedCategory = (category || 'SERVICE').toUpperCase();
  const rate = await MessageBillingRate.findOne({
    countryCode,
    category: normalizedCategory,
    isActive: true,
    effectiveFrom: { $lte: new Date() },
    $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gt: new Date() } }],
  }).sort({ effectiveFrom: -1 });

  if (!rate) {
    throw new Error(`No billing rate configured for ${countryCode}/${normalizedCategory}`);
  }

  return rate;
};

export const createWalletTransaction = async ({
  wallet,
  clientId,
  type,
  amountPaise,
  status = 'completed',
  referenceType,
  referenceId,
  description,
  metadata,
}) => {
  const transaction = await WalletTransaction.create({
    walletId: wallet._id,
    clientId,
    type,
    amountPaise,
    currency: wallet.currency,
    status,
    balanceAfterPaise: wallet.balancePaise,
    reservedAfterPaise: wallet.reservedPaise,
    referenceType,
    referenceId,
    description,
    metadata,
  });

  if (status === 'completed' && ['recharge', 'debit', 'release', 'refund', 'adjustment'].includes(type)) {
    const dedupeKey =
      referenceType && referenceId
        ? `wallet:${type}:${referenceType}:${referenceId}`
        : `wallet:${type}:${transaction._id}`;

    await createNotification({
      clientId,
      type: 'wallet',
      action: 'transaction',
      title: `Wallet ${type}`,
      description: `${description || 'Wallet transaction'}: ₹${fromPaise(amountPaise)}`,
      link: '/admin/wallet',
      metadata: {
        transactionId: transaction._id,
        amountPaise,
        transactionType: type,
        referenceType,
        referenceId,
      },
      dedupeKey,
    });
  }

  return transaction;
};

export const creditWallet = async ({ clientId, amountPaise, referenceType, referenceId, description, metadata }) => {
  const wallet = await getOrCreateWallet(clientId);
  wallet.balancePaise += amountPaise;
  await wallet.save();

  const transaction = await createWalletTransaction({
    wallet,
    clientId,
    type: 'recharge',
    amountPaise,
    referenceType,
    referenceId,
    description,
    metadata,
  });

  return { wallet, transaction };
};

export const debitWallet = async ({ clientId, amountPaise, referenceType, referenceId, description, metadata }) => {
  const wallet = await getOrCreateWallet(clientId);
  const usableBalance = wallet.balancePaise - wallet.reservedPaise;

  if (amountPaise > usableBalance) {
    const error = new Error('Insufficient wallet balance');
    error.statusCode = 402;
    error.code = 'WALLET_INSUFFICIENT_BALANCE';
    error.wallet = wallet;
    throw error;
  }

  wallet.balancePaise = Math.max(0, wallet.balancePaise - amountPaise);
  await wallet.save();

  const transaction = await createWalletTransaction({
    wallet,
    clientId,
    type: 'debit',
    amountPaise,
    referenceType,
    referenceId,
    description,
    metadata,
  });

  return { wallet, transaction };
};

export const reserveWalletAmount = async ({ clientId, amountPaise, referenceType, referenceId, description, metadata }) => {
  const wallet = await getOrCreateWallet(clientId);
  const usableBalance = wallet.balancePaise - wallet.reservedPaise;

  if (amountPaise > usableBalance) {
    const error = new Error('Insufficient wallet balance');
    error.statusCode = 402;
    error.code = 'WALLET_INSUFFICIENT_BALANCE';
    error.wallet = wallet;
    throw error;
  }

  wallet.reservedPaise += amountPaise;
  await wallet.save();

  const transaction = await createWalletTransaction({
    wallet,
    clientId,
    type: 'reserve',
    amountPaise,
    referenceType,
    referenceId,
    description,
    metadata,
  });

  return { wallet, transaction };
};

export const finalizeWalletDebit = async ({ billingEvent, reason = 'delivered' }) => {
  if (!billingEvent || !['reserved'].includes(billingEvent.status)) {
    return null;
  }

  const wallet = await getOrCreateWallet(billingEvent.clientId);
  const amountPaise = billingEvent.estimatedChargePaise;
  wallet.reservedPaise = Math.max(0, wallet.reservedPaise - amountPaise);
  wallet.balancePaise = Math.max(0, wallet.balancePaise - amountPaise);
  await wallet.save();

  const transaction = await createWalletTransaction({
    wallet,
    clientId: billingEvent.clientId,
    type: 'debit',
    amountPaise,
    referenceType: 'message_billing_event',
    referenceId: billingEvent._id.toString(),
    description: `WhatsApp ${billingEvent.category} message charged`,
    metadata: { whatsappMessageId: billingEvent.whatsappMessageId, reason },
  });

  billingEvent.status = 'charged';
  billingEvent.finalChargePaise = amountPaise;
  billingEvent.finalTransactionId = transaction._id;
  billingEvent.reason = reason;
  await billingEvent.save();

  await Message.findOneAndUpdate(
    { whatsappMessageId: billingEvent.whatsappMessageId },
    {
      $set: {
        'metadata.billing.status': 'charged',
        'metadata.billing.finalChargePaise': amountPaise,
        'metadata.billing.finalCharge': fromPaise(amountPaise),
      },
    }
  );

  return { wallet, transaction, billingEvent };
};

export const releaseWalletReservation = async ({ billingEvent, reason = 'failed' }) => {
  if (!billingEvent || !['reserved'].includes(billingEvent.status)) {
    return null;
  }

  const wallet = await getOrCreateWallet(billingEvent.clientId);
  const amountPaise = billingEvent.estimatedChargePaise;
  wallet.reservedPaise = Math.max(0, wallet.reservedPaise - amountPaise);
  await wallet.save();

  const transaction = await createWalletTransaction({
    wallet,
    clientId: billingEvent.clientId,
    type: 'release',
    amountPaise,
    referenceType: 'message_billing_event',
    referenceId: billingEvent._id.toString(),
    description: `WhatsApp ${billingEvent.category} reservation released`,
    metadata: { whatsappMessageId: billingEvent.whatsappMessageId, reason },
  });

  billingEvent.status = 'released';
  billingEvent.reason = reason;
  await billingEvent.save();

  await Message.findOneAndUpdate(
    { whatsappMessageId: billingEvent.whatsappMessageId },
    {
      $set: {
        'metadata.billing.status': 'released',
        'metadata.billing.finalChargePaise': 0,
        'metadata.billing.finalCharge': 0,
      },
    }
  );

  return { wallet, transaction, billingEvent };
};

export const getTemplateCategory = async ({ clientId, templateName }) => {
  const template = await Template.findOne({
    clientId,
    name: templateName,
  }).sort({ updatedAt: -1 });

  return template?.category?.toUpperCase() || 'MARKETING';
};

export const prepareMessageBilling = async ({
  clientId,
  category = 'SERVICE',
  countryCode = 'IN',
  whatsappMessageId = null,
  messageId = null,
  metadata = {},
}) => {
  const normalizedCategory = category.toUpperCase();
  const wallet = await getOrCreateWallet(clientId);
  const rate = await getCurrentRate(normalizedCategory, countryCode);
  const amountPaise = rate.customerRatePaise;

  const walletSystemEnabled = await Settings.getSetting(null, 'system', 'WALLET_SYSTEM_ENABLED', 'true');
  if (walletSystemEnabled === false || walletSystemEnabled === 'false') {
    const billingEvent = await MessageBillingEvent.create({
      clientId,
      messageId,
      whatsappMessageId,
      walletId: wallet._id,
      category: normalizedCategory,
      countryCode,
      currency: wallet.currency,
      estimatedChargePaise: 0,
      finalChargePaise: 0,
      status: 'free',
      reason: 'wallet_system_disabled_globally',
      metadata,
    });

    return { wallet, billingEvent, billingSummary: buildBillingSummary(billingEvent, rate), reserved: false };
  }

  if (amountPaise === 0) {
    const billingEvent = await MessageBillingEvent.create({
      clientId,
      messageId,
      whatsappMessageId,
      walletId: wallet._id,
      category: normalizedCategory,
      countryCode,
      currency: wallet.currency,
      estimatedChargePaise: 0,
      finalChargePaise: 0,
      status: 'free',
      reason: 'service_window_free',
      metadata,
    });

    return { wallet, billingEvent, billingSummary: buildBillingSummary(billingEvent, rate), reserved: false };
  }

  const reservation = await reserveWalletAmount({
    clientId,
    amountPaise,
    referenceType: 'whatsapp_message',
    referenceId: whatsappMessageId || `pending_${Date.now()}`,
    description: `Reserved for WhatsApp ${normalizedCategory} message`,
    metadata,
  });

  const billingEvent = await MessageBillingEvent.create({
    clientId,
    messageId,
    whatsappMessageId,
    walletId: wallet._id,
    reserveTransactionId: reservation.transaction._id,
    category: normalizedCategory,
    countryCode,
    currency: wallet.currency,
    estimatedChargePaise: amountPaise,
    status: 'reserved',
    metadata,
  });

  return { wallet: reservation.wallet, billingEvent, billingSummary: buildBillingSummary(billingEvent, rate), reserved: true };
};

export const attachBillingToMessage = async ({ billingEvent, messageDoc, whatsappMessageId }) => {
  if (!billingEvent || !messageDoc) return null;

  billingEvent.messageId = messageDoc._id;
  billingEvent.whatsappMessageId = whatsappMessageId || messageDoc.whatsappMessageId;
  await billingEvent.save();

  const billing = {
    eventId: billingEvent._id,
    category: billingEvent.category,
    status: billingEvent.status,
    estimatedChargePaise: billingEvent.estimatedChargePaise,
    estimatedCharge: fromPaise(billingEvent.estimatedChargePaise),
    finalChargePaise: billingEvent.finalChargePaise,
    finalCharge: fromPaise(billingEvent.finalChargePaise),
    currency: billingEvent.currency,
  };

  messageDoc.metadata = {
    ...(messageDoc.metadata?.toObject ? messageDoc.metadata.toObject() : messageDoc.metadata || {}),
    billing,
  };
  await messageDoc.save();
  return messageDoc;
};

export const settleBillingForStatus = async ({ whatsappMessageId, status, errorMessage }) => {
  const billingEvent = await MessageBillingEvent.findOne({ whatsappMessageId }).sort({ createdAt: -1 });
  if (!billingEvent) return null;

  if (['delivered', 'read'].includes(status)) {
    return finalizeWalletDebit({ billingEvent, reason: status });
  }

  if (status === 'failed') {
    return releaseWalletReservation({ billingEvent, reason: errorMessage || 'failed' });
  }

  return null;
};

const buildBillingSummary = (billingEvent, rate) => ({
  eventId: billingEvent._id,
  category: billingEvent.category,
  status: billingEvent.status,
  estimatedChargePaise: billingEvent.estimatedChargePaise,
  estimatedCharge: fromPaise(billingEvent.estimatedChargePaise),
  finalChargePaise: billingEvent.finalChargePaise,
  finalCharge: fromPaise(billingEvent.finalChargePaise),
  currency: billingEvent.currency,
  rateId: rate._id,
});

export default {
  ensureIndiaRates,
  getOrCreateWallet,
  creditWallet,
  debitWallet,
  reserveWalletAmount,
  finalizeWalletDebit,
  releaseWalletReservation,
  prepareMessageBilling,
  attachBillingToMessage,
  settleBillingForStatus,
  getTemplateCategory,
};
