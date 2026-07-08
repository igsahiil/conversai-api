import {
  ADDON_CATALOG,
  activateAddon,
  cancelAddon,
  getClientForUser,
  listEntitlements,
} from '../services/addonService.js';
import { getOrCreateWallet, fromPaise as walletFromPaise } from '../services/walletService.js';
import {
  AI_TOKEN_PACKS,
  getOrCreateAITokenAccount,
  purchaseAITokenPack,
  serializeAITokenAccount,
} from '../services/aiTokenService.js';
import logger from '../utils/logger.js';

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

export default {
  getAddonCatalog,
  getAddonEntitlements,
  activateClientAddon,
  cancelClientAddon,
  getAITokenBalance,
  purchaseAITokens,
};
