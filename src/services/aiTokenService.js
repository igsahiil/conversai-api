import AITokenAccount from '../models/AITokenAccount.js';
import AITokenTransaction from '../models/AITokenTransaction.js';
import { debitWallet, fromPaise } from './walletService.js';

export const AI_TOKEN_PACKS = [
  {
    key: 'ai_tokens_1m',
    name: '1M AI tokens',
    tokens: 1000000,
    pricePaise: 49900,
    currency: 'INR',
    description: 'Starter token pack for light AI usage.',
  },
  {
    key: 'ai_tokens_5m',
    name: '5M AI tokens',
    tokens: 5000000,
    pricePaise: 199900,
    currency: 'INR',
    description: 'Best for active support teams.',
  },
  {
    key: 'ai_tokens_10m',
    name: '10M AI tokens',
    tokens: 10000000,
    pricePaise: 349900,
    currency: 'INR',
    description: 'High-volume AI usage pack.',
  },
];

export const getTokenPack = (packKey) => AI_TOKEN_PACKS.find((pack) => pack.key === packKey);

export const estimateTokensFromText = (value) => Math.ceil(String(value || '').length / 4);

export const estimateMessagesTokens = (messages = []) =>
  messages.reduce((total, message) => total + estimateTokensFromText(message.content) + 4, 0);

export const getOrCreateAITokenAccount = async (clientId) => {
  let account = await AITokenAccount.findOne({ clientId });
  if (!account) {
    account = await AITokenAccount.create({ clientId });
  }
  return account;
};

export const serializeAITokenAccount = (account) => {
  const obj = account.toObject ? account.toObject() : account;
  const availableTokens = Math.max(0, Number(obj.purchasedTokens || 0) - Number(obj.usedTokens || 0));
  return {
    id: obj._id || obj.id,
    clientId: obj.clientId,
    purchasedTokens: obj.purchasedTokens || 0,
    usedTokens: obj.usedTokens || 0,
    availableTokens,
    status: availableTokens > 0 ? 'active' : 'exhausted',
    lastPurchasedAt: obj.lastPurchasedAt || null,
  };
};

export const ensureAITokens = async (clientId, minimumTokens = 1) => {
  const account = await getOrCreateAITokenAccount(clientId);
  const availableTokens = account.purchasedTokens - account.usedTokens;
  if (availableTokens < minimumTokens) {
    account.status = 'exhausted';
    await account.save();
    const error = new Error('AI token balance is exhausted');
    error.statusCode = 402;
    error.code = 'AI_TOKENS_REQUIRED';
    error.availableTokens = Math.max(0, availableTokens);
    throw error;
  }
  return account;
};

export const purchaseAITokenPack = async ({ clientId, packKey, userId }) => {
  const pack = getTokenPack(packKey);
  if (!pack) {
    const error = new Error('AI token pack not found');
    error.statusCode = 404;
    throw error;
  }

  const debit = await debitWallet({
    clientId,
    amountPaise: pack.pricePaise,
    referenceType: 'ai_token_pack',
    referenceId: `${pack.key}:${Date.now()}`,
    description: `${pack.name} purchase`,
    metadata: {
      packKey,
      tokens: pack.tokens,
      price: fromPaise(pack.pricePaise),
      userId,
    },
  });

  const account = await getOrCreateAITokenAccount(clientId);
  account.purchasedTokens += pack.tokens;
  account.status = 'active';
  account.lastPurchasedAt = new Date();
  await account.save();

  const transaction = await AITokenTransaction.create({
    clientId,
    accountId: account._id,
    type: 'purchase',
    tokens: pack.tokens,
    balanceAfterTokens: account.purchasedTokens - account.usedTokens,
    referenceType: 'wallet_transaction',
    referenceId: debit.transaction._id.toString(),
    description: `${pack.name} purchased`,
    metadata: { packKey, walletTransactionId: debit.transaction._id, userId },
  });

  return { account, transaction, wallet: debit.wallet, walletTransaction: debit.transaction, pack };
};

export const grantAITokens = async ({
  clientId,
  tokens,
  reason,
  referenceType,
  referenceId,
  metadata = {},
}) => {
  const account = await getOrCreateAITokenAccount(clientId);
  account.purchasedTokens += Number(tokens || 0);
  account.status = account.purchasedTokens - account.usedTokens > 0 ? 'active' : 'exhausted';
  if (!account.lastPurchasedAt) account.lastPurchasedAt = new Date();
  await account.save();

  const transaction = await AITokenTransaction.create({
    clientId,
    accountId: account._id,
    type: 'adjustment',
    tokens: Number(tokens || 0),
    balanceAfterTokens: account.purchasedTokens - account.usedTokens,
    referenceType,
    referenceId,
    description: reason || 'AI token grant',
    metadata,
  });

  return { account, transaction };
};

export const consumeAITokens = async ({
  clientId,
  inputTokens = 0,
  outputTokens = 0,
  action,
  provider,
  model,
  referenceId,
}) => {
  const account = await getOrCreateAITokenAccount(clientId);
  const requestedTokens = Math.max(1, Math.ceil(Number(inputTokens || 0) + Number(outputTokens || 0)));
  const availableTokens = Math.max(0, account.purchasedTokens - account.usedTokens);
  const consumedTokens = Math.min(requestedTokens, availableTokens);

  account.usedTokens += consumedTokens;
  account.status = account.purchasedTokens - account.usedTokens > 0 ? 'active' : 'exhausted';
  await account.save();

  const transaction = await AITokenTransaction.create({
    clientId,
    accountId: account._id,
    type: 'usage',
    tokens: consumedTokens,
    balanceAfterTokens: account.purchasedTokens - account.usedTokens,
    referenceType: 'ai_interaction',
    referenceId,
    description: `${action || 'AI'} token usage`,
    metadata: {
      action,
      provider,
      model,
      inputTokens,
      outputTokens,
      requestedTokens,
    },
  });

  return { account, transaction, consumedTokens, requestedTokens };
};

export const purchaseAITokensWithPayment = async ({ clientId, packKey, userId, transactionId, paymentMethod = 'razorpay' }) => {
  const pack = getTokenPack(packKey);
  if (!pack) {
    const error = new Error('AI token pack not found');
    error.statusCode = 404;
    throw error;
  }

  const account = await getOrCreateAITokenAccount(clientId);
  account.purchasedTokens += pack.tokens;
  account.status = 'active';
  account.lastPurchasedAt = new Date();
  await account.save();

  const transaction = await AITokenTransaction.create({
    clientId,
    accountId: account._id,
    type: 'purchase',
    tokens: pack.tokens,
    balanceAfterTokens: account.purchasedTokens - account.usedTokens,
    referenceType: 'direct_payment',
    referenceId: transactionId || `${pack.key}:${Date.now()}`,
    description: `${pack.name} purchased (direct payment)`,
    metadata: { packKey, userId, paymentMethod, isDirectPaid: true },
  });

  return { account, transaction, pack };
};
