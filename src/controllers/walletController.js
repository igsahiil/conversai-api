import WalletTransaction from '../models/WalletTransaction.js';
import Wallet from '../models/Wallet.js';
import MessageBillingRate from '../models/MessageBillingRate.js';
import Client from '../models/Client.js';
import PaymentProviderConfig from '../models/PaymentProviderConfig.js';
import Settings from '../models/Settings.js';
import logger from '../utils/logger.js';
import {
  createConfiguredRazorpayOrder as createGatewayOrder,
  getConfiguredRazorpayKeyId,
  getConfiguredRazorpaySettings,
  verifyConfiguredRazorpayPayment as verifyRazorpayPayment,
} from '../utils/razorpay.js';
import {
  ensureIndiaRates,
  fromPaise,
  getOrCreateWallet,
  toPaise,
} from '../services/walletService.js';
import { convertToINR as convertPaymentToINR, normalizeCurrencyCode } from '../services/currencyService.js';

const MIN_RECHARGE_PAISE = 10000;
const MAX_RECHARGE_PAISE = 10000000;

const canManageClient = (user, client) =>
  ['admin', 'super-admin'].includes(user.role) ||
  client.userId.toString() === user._id.toString();

const getAuthorizedClient = async (req, clientId) => {
  const client = await Client.findById(clientId || req.user.clientId);
  if (!client) {
    const error = new Error('Client not found');
    error.statusCode = 404;
    throw error;
  }
  if (!canManageClient(req.user, client)) {
    const error = new Error('Not authorized to access this wallet');
    error.statusCode = 403;
    throw error;
  }
  return client;
};

const handleError = (error, res, next, context) => {
  logger.error(`${context}: ${error.message}`);
  if (error.statusCode) {
    return res.status(error.statusCode).json({ success: false, message: error.message });
  }
  if (error.response?.data?.error?.description) {
    return res.status(502).json({ success: false, message: error.response.data.error.description });
  }
  return next(error);
};

export const getWallet = async (req, res, next) => {
  try {
    const client = await getAuthorizedClient(req, req.query.clientId);
    const wallet = await getOrCreateWallet(client._id);
    const recentTransactions = await WalletTransaction.find({ clientId: client._id })
      .sort({ createdAt: -1 })
      .limit(20);

    const walletSystemEnabledSetting = await Settings.getSetting(null, 'system', 'WALLET_SYSTEM_ENABLED', 'true');
    const walletSystemEnabled = walletSystemEnabledSetting === true || walletSystemEnabledSetting === 'true';

    res.status(200).json({
      success: true,
      walletSystemEnabled,
      data: {
        wallet,
        summary: {
          balance: fromPaise(wallet.balancePaise),
          reserved: fromPaise(wallet.reservedPaise),
          usableBalance: fromPaise(wallet.balancePaise - wallet.reservedPaise),
          lowBalanceThreshold: fromPaise(wallet.lowBalanceThresholdPaise),
          currency: wallet.currency,
        },
        recentTransactions,
      },
    });
  } catch (error) {
    handleError(error, res, next, 'Get wallet error');
  }
};

export const getWalletTransactions = async (req, res, next) => {
  try {
    const client = await getAuthorizedClient(req, req.query.clientId);
    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const skip = (page - 1) * limit;

    const [transactions, total] = await Promise.all([
      WalletTransaction.find({ clientId: client._id }).sort({ createdAt: -1 }).skip(skip).limit(limit),
      WalletTransaction.countDocuments({ clientId: client._id }),
    ]);

    res.status(200).json({
      success: true,
      data: transactions,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    handleError(error, res, next, 'Get wallet transactions error');
  }
};

export const getWalletRates = async (req, res, next) => {
  try {
    await ensureIndiaRates();
    const rates = await MessageBillingRate.find({
      countryCode: req.query.countryCode || 'IN',
      isActive: true,
    }).sort({ category: 1, effectiveFrom: -1 });

    res.status(200).json({
      success: true,
      data: rates.map((rate) => ({
        ...rate.toObject(),
        metaRate: fromPaise(rate.metaRatePaise),
        customerRate: fromPaise(rate.customerRatePaise),
      })),
    });
  } catch (error) {
    handleError(error, res, next, 'Get wallet rates error');
  }
};

export const createWalletRechargeOrder = async (req, res, next) => {
  try {
    const { amount, clientId, provider: requestedProvider = 'razorpay', currency: requestedCurrency = 'INR' } = req.body;
    const client = await getAuthorizedClient(req, clientId);
    const provider = String(requestedProvider || 'razorpay').toLowerCase();
    const requestedPaymentCurrency = normalizeCurrencyCode(requestedCurrency);
    const fx = await convertPaymentToINR(amount, requestedPaymentCurrency);
    const amountPaise = toPaise(fx.baseAmount);

    if (amountPaise < MIN_RECHARGE_PAISE || amountPaise > MAX_RECHARGE_PAISE) {
      return res.status(400).json({
        success: false,
        message: 'Recharge amount must be between ₹100 and ₹1,00,000',
      });
    }

    if (provider !== 'razorpay') {
      const providerConfig = await PaymentProviderConfig.findOne({
        provider,
        enabled: true,
        isConfigured: true,
      });

      if (!providerConfig) {
        return res.status(400).json({
          success: false,
          message: 'Selected payment provider is not available',
        });
      }

      if (!['manual', 'bank_transfer'].includes(provider)) {
        return res.status(501).json({
          success: false,
          message: `${providerConfig.displayName} checkout is not implemented yet`,
        });
      }

      const wallet = await getOrCreateWallet(client._id);
      const settings = providerConfig.settings instanceof Map
        ? Object.fromEntries(providerConfig.settings)
        : providerConfig.settings || {};
      const referenceId = `${provider}_${Date.now()}_${client._id.toString().slice(-6)}`;
      const transaction = await WalletTransaction.create({
        walletId: wallet._id,
        clientId: client._id,
        type: 'recharge',
        amountPaise,
        currency: wallet.currency || 'INR',
        status: 'pending',
        balanceAfterPaise: wallet.balancePaise,
        reservedAfterPaise: wallet.reservedPaise,
        referenceType: provider,
        referenceId,
        description: `Wallet recharge pending via ${providerConfig.displayName}`,
        metadata: {
          provider,
          providerName: providerConfig.displayName,
          requestedBy: req.user._id,
          instructions: settings.instructions || settings.paymentInstructions || '',
          paymentCurrency: fx.paymentCurrency,
          paymentAmount: fx.paymentAmount,
          baseCurrency: fx.baseCurrency,
          baseAmount: fx.baseAmount,
          fxRate: fx.rate,
          fxRatesFetchedAt: fx.ratesFetchedAt,
          fxRatesStale: fx.ratesStale,
        },
      });

      return res.status(201).json({
        success: true,
        message: 'Wallet recharge request created',
        data: {
          provider,
          providerName: providerConfig.displayName,
          checkoutType: 'offline',
          referenceId,
          transaction,
          amountPaise,
          amountRupees: fromPaise(amountPaise),
          currency: wallet.currency || 'INR',
          paymentCurrency: fx.paymentCurrency,
          paymentAmount: fx.paymentAmount,
          baseCurrency: fx.baseCurrency,
          baseAmount: fx.baseAmount,
          fxRate: fx.rate,
          instructions: settings.instructions || settings.paymentInstructions || '',
        },
      });
    }

    const razorpaySettings = await getConfiguredRazorpaySettings();
    const providerDefaultCurrency = normalizeCurrencyCode(razorpaySettings.currency || 'INR');
    const supportedCurrencies = String(razorpaySettings.supportedCurrencies || providerDefaultCurrency)
      .split(',')
      .map((currency) => normalizeCurrencyCode(currency))
      .filter(Boolean);
    const canPaySelectedCurrency = supportedCurrencies.includes(fx.paymentCurrency);
    const checkoutCurrency = canPaySelectedCurrency ? fx.paymentCurrency : 'INR';
    const checkoutAmount = checkoutCurrency === fx.paymentCurrency ? fx.paymentAmount : fx.baseAmount;
    const order = await createGatewayOrder({
      amount: checkoutAmount,
      currency: checkoutCurrency,
      receipt: `${razorpaySettings.receiptPrefix || 'wallet'}_${Date.now()}`.slice(0, 40),
      notes: {
        type: 'wallet_recharge',
        clientId: client._id.toString(),
        clientName: client.name,
        paymentCurrency: fx.paymentCurrency,
        baseCurrency: fx.baseCurrency,
      },
    });

    const wallet = await getOrCreateWallet(client._id);
    const transaction = await WalletTransaction.create({
      walletId: wallet._id,
      clientId: client._id,
      type: 'recharge',
      amountPaise,
      currency: wallet.currency || 'INR',
      status: 'pending',
      balanceAfterPaise: wallet.balancePaise,
      reservedAfterPaise: wallet.reservedPaise,
      referenceType: 'razorpay_order',
      referenceId: order.id,
      description: `Wallet recharge pending via Razorpay`,
      metadata: {
        provider: 'razorpay',
        requestedBy: req.user._id,
        paymentCurrency: fx.paymentCurrency,
        paymentAmount: fx.paymentAmount,
        baseCurrency: fx.baseCurrency,
        baseAmount: fx.baseAmount,
        fxRate: fx.rate,
        fxRatesFetchedAt: fx.ratesFetchedAt,
        fxRatesStale: fx.ratesStale,
        checkoutCurrency,
        checkoutAmount,
        checkoutFallsBackToBase: checkoutCurrency !== fx.paymentCurrency,
      },
    });

    res.status(201).json({
      success: true,
      message: 'Wallet recharge order created',
      data: {
        provider: 'razorpay',
        checkoutType: 'online',
        keyId: order.keyId || await getConfiguredRazorpayKeyId(),
        orderId: order.id,
        amount: order.amount,
        amountPaise,
        amountRupees: fromPaise(amountPaise),
        currency: order.currency,
        transactionId: transaction._id,
        paymentCurrency: fx.paymentCurrency,
        paymentAmount: fx.paymentAmount,
        baseCurrency: fx.baseCurrency,
        baseAmount: fx.baseAmount,
        fxRate: fx.rate,
        checkoutCurrency,
        checkoutAmount,
        checkoutFallsBackToBase: checkoutCurrency !== fx.paymentCurrency,
        receipt: order.receipt,
        themeColor: razorpaySettings.themeColor || '#059669',
      },
    });
  } catch (error) {
    handleError(error, res, next, 'Create wallet recharge order error');
  }
};

export const verifyWalletRecharge = async (req, res, next) => {
  try {
    const {
      clientId,
      provider = 'razorpay',
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body;

    if (provider !== 'razorpay') {
      return res.status(400).json({
        success: false,
        message: 'Only Razorpay recharge can be verified online. Offline recharges need admin approval.',
      });
    }

    const client = await getAuthorizedClient(req, clientId);

    const existing = await WalletTransaction.findOne({
      type: 'recharge',
      referenceType: 'razorpay_order',
      referenceId: razorpay_order_id,
      status: 'completed',
    });

    if (existing) {
      const wallet = await getOrCreateWallet(client._id);
      return res.status(200).json({
        success: true,
        message: 'Wallet recharge already verified',
        data: { wallet, transaction: existing },
      });
    }

    const pending = await WalletTransaction.findOne({
      clientId: client._id,
      type: 'recharge',
      referenceType: 'razorpay_order',
      referenceId: razorpay_order_id,
      status: 'pending',
    });

    if (!pending) {
      return res.status(404).json({
        success: false,
        message: 'Pending wallet recharge order not found',
      });
    }

    const metadata = pending.metadata || {};

    await verifyRazorpayPayment({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      expectedAmount: Number(metadata.checkoutAmount || fromPaise(pending.amountPaise)),
      expectedCurrency: metadata.checkoutCurrency || pending.currency || 'INR',
    });

    const wallet = await getOrCreateWallet(client._id);
    wallet.balancePaise += pending.amountPaise;
    await wallet.save();

    pending.status = 'completed';
    pending.referenceId = razorpay_order_id;
    pending.balanceAfterPaise = wallet.balancePaise;
    pending.reservedAfterPaise = wallet.reservedPaise;
    pending.description = 'Wallet recharge via Razorpay';
    pending.metadata = {
      ...metadata,
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      verifiedBy: req.user._id,
      verifiedAt: new Date(),
    };
    await pending.save();

    res.status(200).json({
      success: true,
      message: 'Wallet recharged successfully',
      data: { wallet, transaction: pending },
    });
  } catch (error) {
    handleError(error, res, next, 'Verify wallet recharge error');
  }
};

export const getPendingRecharges = async (req, res, next) => {
  try {
    const transactions = await WalletTransaction.find({
      type: 'recharge',
      status: 'pending',
      referenceType: { $in: ['manual', 'bank_transfer'] }
    }).populate('clientId', 'name phone email').sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      data: transactions
    });
  } catch (error) {
    next(error);
  }
};

export const approveRecharge = async (req, res, next) => {
  try {
    const transaction = await WalletTransaction.findById(req.params.id);
    if (!transaction) {
      return res.status(404).json({ success: false, message: 'Transaction not found' });
    }
    if (transaction.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Transaction is not pending' });
    }

    const wallet = await Wallet.findOne({ clientId: transaction.clientId });
    if (!wallet) {
      return res.status(404).json({ success: false, message: 'Wallet not found' });
    }

    wallet.balancePaise += transaction.amountPaise;
    await wallet.save();

    transaction.status = 'completed';
    transaction.balanceAfterPaise = wallet.balancePaise;
    transaction.reservedAfterPaise = wallet.reservedPaise;
    await transaction.save();

    // Send notification
    const { createNotification } = await import('../services/notificationService.js');
    await createNotification({
      clientId: transaction.clientId,
      type: 'wallet',
      action: 'transaction',
      title: 'Wallet Recharge Approved',
      description: `Your recharge of ₹${fromPaise(transaction.amountPaise)} via ${transaction.referenceType?.replace('_', ' ')} has been approved.`,
      link: '/admin/wallet'
    });

    res.status(200).json({
      success: true,
      message: 'Recharge transaction approved successfully',
      data: transaction
    });
  } catch (error) {
    next(error);
  }
};

export const rejectRecharge = async (req, res, next) => {
  try {
    const transaction = await WalletTransaction.findById(req.params.id);
    if (!transaction) {
      return res.status(404).json({ success: false, message: 'Transaction not found' });
    }
    if (transaction.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Transaction is not pending' });
    }

    transaction.status = 'failed';
    await transaction.save();

    // Send notification
    const { createNotification } = await import('../services/notificationService.js');
    await createNotification({
      clientId: transaction.clientId,
      type: 'wallet',
      action: 'transaction',
      title: 'Wallet Recharge Rejected',
      description: `Your recharge of ₹${fromPaise(transaction.amountPaise)} via ${transaction.referenceType?.replace('_', ' ')} was rejected. Please contact support.`,
      link: '/admin/wallet'
    });

    res.status(200).json({
      success: true,
      message: 'Recharge transaction rejected successfully',
      data: transaction
    });
  } catch (error) {
    next(error);
  }
};

export default {
  getWallet,
  getWalletTransactions,
  getWalletRates,
  createWalletRechargeOrder,
  verifyWalletRecharge,
  getPendingRecharges,
  approveRecharge,
  rejectRecharge,
};
