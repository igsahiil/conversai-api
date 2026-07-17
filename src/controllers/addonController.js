import {
  ADDON_CATALOG,
  activateAddon,
  cancelAddon,
  getClientForUser,
  listEntitlements,
  activateAddonWithPayment,
  getAddonDefinition,
} from '../services/addonService.js';
import { getOrCreateWallet, fromPaise as walletFromPaise } from '../services/walletService.js';
import {
  AI_TOKEN_PACKS,
  getOrCreateAITokenAccount,
  purchaseAITokenPack,
  serializeAITokenAccount,
  purchaseAITokensWithPayment,
  getTokenPack,
} from '../services/aiTokenService.js';
import logger from '../utils/logger.js';
import paymentConfig from '../config/payment.js';
import {
  createConfiguredRazorpayOrder as createGatewayOrder,
  getConfiguredRazorpayKeyId,
  getConfiguredRazorpaySettings,
  verifyConfiguredRazorpayPayment as verifyRazorpayPayment,
} from '../utils/razorpay.js';


const serializeEntitlement = (entitlement) => ({
  id: entitlement._id,
  clientId: entitlement.clientId,
  addonKey: entitlement.addonKey,
  status: entitlement.status,
  pricePaise: entitlement.pricePaise,
  currency: entitlement.currency,
  billingCycle: entitlement.billingCycle,
  activatedAt: entitlement.activatedAt,
  expiresAt: entitlement.expiresAt,
  lastPaymentTransactionId: entitlement.lastPaymentTransactionId,
  metadata: entitlement.metadata || {},
});

const serializeCatalog = (entitlements = []) =>
  ADDON_CATALOG.map((addon) => {
    const entitlement = entitlements.find((item) => item.addonKey === addon.key);
    return {
      ...addon,
      price: walletFromPaise(addon.pricePaise),
      entitlement: entitlement ? serializeEntitlement(entitlement) : null,
      status: entitlement?.status || 'inactive',
    };
  });

export const getAddonCatalog = async (req, res, next) => {
  try {
    const client = await getClientForUser(req, req.query.clientId);
    const [entitlements, wallet] = await Promise.all([
      listEntitlements(client._id),
      getOrCreateWallet(client._id),
    ]);

    res.status(200).json({
      success: true,
      data: serializeCatalog(entitlements),
      wallet: {
        balance: walletFromPaise(wallet.balancePaise),
        reserved: walletFromPaise(wallet.reservedPaise),
        usableBalance: walletFromPaise(wallet.balancePaise - wallet.reservedPaise),
        currency: wallet.currency,
      },
    });
  } catch (error) {
    logger.error(`Get add-on catalog error: ${error.message}`);
    next(error);
  }
};

export const getAddonEntitlements = async (req, res, next) => {
  try {
    const client = await getClientForUser(req, req.query.clientId);
    const entitlements = await listEntitlements(client._id);
    res.status(200).json({
      success: true,
      data: entitlements.map(serializeEntitlement),
    });
  } catch (error) {
    logger.error(`Get add-on entitlements error: ${error.message}`);
    next(error);
  }
};

export const activateClientAddon = async (req, res, next) => {
  try {
    const client = await getClientForUser(req, req.body.clientId);
    const result = await activateAddon({
      clientId: client._id,
      addonKey: req.params.addonKey,
      userId: req.user._id,
    });

    res.status(result.alreadyActive ? 200 : 201).json({
      success: true,
      message: result.alreadyActive ? 'Add-on is already active' : 'Add-on activated',
      data: {
        entitlement: serializeEntitlement(result.entitlement),
        wallet: result.wallet
          ? {
              balance: walletFromPaise(result.wallet.balancePaise),
              reserved: walletFromPaise(result.wallet.reservedPaise),
              usableBalance: walletFromPaise(result.wallet.balancePaise - result.wallet.reservedPaise),
              currency: result.wallet.currency,
            }
          : null,
        transaction: result.transaction || null,
        tokenGrant: result.tokenGrant || null,
      },
    });
  } catch (error) {
    logger.error(`Activate add-on error: ${error.message}`);
    if (error.code === 'WALLET_INSUFFICIENT_BALANCE') {
      return res.status(402).json({
        success: false,
        code: error.code,
        message: 'Insufficient wallet balance to activate this add-on',
      });
    }
    next(error);
  }
};

export const cancelClientAddon = async (req, res, next) => {
  try {
    const client = await getClientForUser(req, req.body.clientId);
    const entitlement = await cancelAddon({
      clientId: client._id,
      addonKey: req.params.addonKey,
    });
    res.status(200).json({
      success: true,
      message: 'Add-on cancelled',
      data: serializeEntitlement(entitlement),
    });
  } catch (error) {
    logger.error(`Cancel add-on error: ${error.message}`);
    next(error);
  }
};

export const getAITokenBalance = async (req, res, next) => {
  try {
    const client = await getClientForUser(req, req.query.clientId);
    const account = await getOrCreateAITokenAccount(client._id);
    res.status(200).json({
      success: true,
      data: serializeAITokenAccount(account),
      packs: AI_TOKEN_PACKS.map((pack) => ({
        ...pack,
        price: walletFromPaise(pack.pricePaise),
      })),
    });
  } catch (error) {
    logger.error(`Get AI token balance error: ${error.message}`);
    next(error);
  }
};

export const purchaseAITokens = async (req, res, next) => {
  try {
    const client = await getClientForUser(req, req.body.clientId);
    const result = await purchaseAITokenPack({
      clientId: client._id,
      packKey: req.body.packKey,
      userId: req.user._id,
    });

    res.status(201).json({
      success: true,
      message: 'AI tokens added',
      data: {
        account: serializeAITokenAccount(result.account),
        transaction: result.transaction,
        wallet: result.wallet
          ? {
              balance: walletFromPaise(result.wallet.balancePaise),
              reserved: walletFromPaise(result.wallet.reservedPaise),
              usableBalance: walletFromPaise(result.wallet.balancePaise - result.wallet.reservedPaise),
              currency: result.wallet.currency,
            }
          : null,
        pack: {
          ...result.pack,
          price: walletFromPaise(result.pack.pricePaise),
        },
      },
    });
  } catch (error) {
    logger.error(`Purchase AI tokens error: ${error.message}`);
    if (error.code === 'WALLET_INSUFFICIENT_BALANCE') {
      return res.status(402).json({
        success: false,
        code: error.code,
        message: 'Insufficient wallet balance to buy this AI token pack',
      });
    }
    next(error);
  }
};

export const createAddonPaymentOrder = async (req, res, next) => {
  try {
    const client = await getClientForUser(req, req.body.clientId);
    const { addonKey } = req.params;

    const addon = getAddonDefinition(addonKey);
    if (!addon) {
      return res.status(404).json({
        success: false,
        message: 'Add-on not found in catalog',
      });
    }

    if (addon.type === 'free' || addon.pricePaise <= 0) {
      return res.status(400).json({
        success: false,
        message: 'This add-on is free and does not require payment',
      });
    }

    const amount = addon.pricePaise / 100;
    const currency = addon.currency || 'INR';

    const razorpaySettings = await getConfiguredRazorpaySettings();
    const receiptPrefix = razorpaySettings.receiptPrefix || paymentConfig.orderReceiptPrefix || 'rcpt';
    const receipt = `${receiptPrefix}_addon_${Date.now()}`.slice(0, 40);

    const order = await createGatewayOrder({
      amount,
      currency: razorpaySettings.currency || currency,
      receipt,
      notes: {
        clientId: client._id.toString(),
        addonKey,
        addonName: addon.name,
      },
    });

    res.status(201).json({
      success: true,
      message: 'Razorpay order created successfully',
      data: {
        keyId: order.keyId || await getConfiguredRazorpayKeyId(),
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        receipt: order.receipt,
        paymentMethods: razorpaySettings.allowedMethods || 'all',
        themeColor: razorpaySettings.themeColor || paymentConfig.checkoutThemeColor,
        configSource: order.configSource || 'env',
        addon: {
          key: addon.key,
          name: addon.name,
          amount,
          currency,
        },
      },
    });
  } catch (error) {
    logger.error(`Create addon Razorpay order error: ${error.message}`);
    next(error);
  }
};

export const verifyAddonPayment = async (req, res, next) => {
  try {
    const client = await getClientForUser(req, req.body.clientId);
    const { addonKey } = req.params;
    const { razorpay_payment_id, razorpay_order_id, razorpay_signature } = req.body;

    if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: 'Missing payment details',
      });
    }

    const addon = getAddonDefinition(addonKey);
    if (!addon) {
      return res.status(404).json({
        success: false,
        message: 'Add-on not found in catalog',
      });
    }

    const expectedAmount = addon.pricePaise / 100;
    const expectedCurrency = addon.currency || 'INR';

    await verifyRazorpayPayment({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      expectedAmount,
      expectedCurrency,
    });

    const result = await activateAddonWithPayment({
      clientId: client._id,
      addonKey,
      userId: req.user._id,
      transactionId: razorpay_payment_id,
    });

    res.status(200).json({
      success: true,
      message: 'Add-on payment verified and activated successfully',
      data: {
        entitlement: serializeEntitlement(result.entitlement),
        tokenGrant: result.tokenGrant || null,
      },
    });
  } catch (error) {
    logger.error(`Verify addon payment error: ${error.message}`);
    next(error);
  }
};

export const createAITokenPaymentOrder = async (req, res, next) => {
  try {
    const client = await getClientForUser(req, req.body.clientId);
    const { packKey } = req.body;

    const pack = getTokenPack(packKey);
    if (!pack) {
      return res.status(404).json({
        success: false,
        message: 'AI token pack not found',
      });
    }

    const amount = pack.pricePaise / 100;
    const currency = pack.currency || 'INR';

    const razorpaySettings = await getConfiguredRazorpaySettings();
    const receiptPrefix = razorpaySettings.receiptPrefix || paymentConfig.orderReceiptPrefix || 'rcpt';
    const receipt = `${receiptPrefix}_aitoken_${Date.now()}`.slice(0, 40);

    const order = await createGatewayOrder({
      amount,
      currency: razorpaySettings.currency || currency,
      receipt,
      notes: {
        clientId: client._id.toString(),
        packKey,
        packName: pack.name,
      },
    });

    res.status(201).json({
      success: true,
      message: 'Razorpay order created successfully for AI tokens',
      data: {
        keyId: order.keyId || await getConfiguredRazorpayKeyId(),
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        receipt: order.receipt,
        paymentMethods: razorpaySettings.allowedMethods || 'all',
        themeColor: razorpaySettings.themeColor || paymentConfig.checkoutThemeColor,
        configSource: order.configSource || 'env',
        pack: {
          key: pack.key,
          name: pack.name,
          amount,
          currency,
        },
      },
    });
  } catch (error) {
    logger.error(`Create AI tokens Razorpay order error: ${error.message}`);
    next(error);
  }
};

export const verifyAITokenPayment = async (req, res, next) => {
  try {
    const client = await getClientForUser(req, req.body.clientId);
    const { packKey, razorpay_payment_id, razorpay_order_id, razorpay_signature } = req.body;

    if (!packKey || !razorpay_payment_id || !razorpay_order_id || !razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: 'Missing purchase details',
      });
    }

    const pack = getTokenPack(packKey);
    if (!pack) {
      return res.status(404).json({
        success: false,
        message: 'AI token pack not found',
      });
    }

    const expectedAmount = pack.pricePaise / 100;
    const expectedCurrency = pack.currency || 'INR';

    await verifyRazorpayPayment({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      expectedAmount,
      expectedCurrency,
    });

    const result = await purchaseAITokensWithPayment({
      clientId: client._id,
      packKey,
      userId: req.user._id,
      transactionId: razorpay_payment_id,
    });

    res.status(200).json({
      success: true,
      message: 'AI tokens purchase verified successfully',
      data: {
        account: serializeAITokenAccount(result.account),
        transaction: result.transaction,
        pack: {
          ...result.pack,
          price: walletFromPaise(result.pack.pricePaise),
        },
      },
    });
  } catch (error) {
    logger.error(`Verify AI tokens payment error: ${error.message}`);
    next(error);
  }
};

export default {
  getAddonCatalog,
  getAddonEntitlements,
  activateClientAddon,
  cancelClientAddon,
  getAITokenBalance,
  purchaseAITokens,
  createAddonPaymentOrder,
  verifyAddonPayment,
  createAITokenPaymentOrder,
  verifyAITokenPayment,
};
