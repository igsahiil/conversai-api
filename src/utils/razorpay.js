import crypto from 'crypto';
import axios from 'axios';
import PaymentProviderConfig from '../models/PaymentProviderConfig.js';

const RAZORPAY_API_URL = 'https://api.razorpay.com/v1';
const ZERO_DECIMAL_CURRENCIES = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);

export const getRazorpayKeyId = () => process.env.RAZORPAY_KEY_ID || '';

const getRazorpayKeySecret = () => process.env.RAZORPAY_KEY_SECRET || '';

const getConfiguredRazorpay = async () => {
  const provider = await PaymentProviderConfig.findOne({
    provider: 'razorpay',
    enabled: true,
    isConfigured: true,
  });

  if (!provider) {
    return {
      keyId: getRazorpayKeyId(),
      keySecret: getRazorpayKeySecret(),
      settings: {},
      source: 'env',
    };
  }

  const credentials = provider.getDecryptedCredentials();
  return {
    keyId: credentials.keyId || getRazorpayKeyId(),
    keySecret: credentials.keySecret || getRazorpayKeySecret(),
    settings: provider.settings instanceof Map ? Object.fromEntries(provider.settings) : provider.settings || {},
    source: 'database',
  };
};

const getRazorpayAuth = () => {
  const keyId = getRazorpayKeyId();
  const keySecret = getRazorpayKeySecret();

  if (!keyId || !keySecret) {
    throw new Error('Razorpay credentials are not configured');
  }

  return {
    username: keyId,
    password: keySecret,
  };
};

const getConfiguredRazorpayAuth = async () => {
  const config = await getConfiguredRazorpay();
  if (!config.keyId || !config.keySecret) {
    throw new Error('Razorpay credentials are not configured');
  }
  return {
    username: config.keyId,
    password: config.keySecret,
    keyId: config.keyId,
    settings: config.settings,
    source: config.source,
  };
};

export const getPlanAmount = (plan, billingCycle = 'monthly') => {
  const cycle = billingCycle === 'yearly' ? 'yearly' : 'monthly';
  return Number(plan?.price?.[cycle] || 0);
};

export const getPlanCurrency = (plan) => (plan?.price?.currency || 'INR').toUpperCase();

export const toSubunits = (amount, currency = 'INR') => {
  const numericAmount = Number(amount);
  const normalizedCurrency = currency.toUpperCase();

  if (!Number.isFinite(numericAmount) || numericAmount < 0) {
    throw new Error('Invalid payment amount');
  }

  if (ZERO_DECIMAL_CURRENCIES.has(normalizedCurrency)) {
    return Math.round(numericAmount);
  }

  return Math.round(numericAmount * 100);
};

export const createRazorpayOrder = async ({ amount, currency, receipt, notes = {} }) => {
  const normalizedCurrency = currency.toUpperCase();
  const orderPayload = {
    amount: toSubunits(amount, normalizedCurrency),
    currency: normalizedCurrency,
    receipt,
    notes,
  };

  const response = await axios.post(`${RAZORPAY_API_URL}/orders`, orderPayload, {
    auth: getRazorpayAuth(),
    headers: {
      'Content-Type': 'application/json',
    },
  });

  return response.data;
};

export const getConfiguredRazorpayKeyId = async () => {
  const config = await getConfiguredRazorpay();
  return config.keyId || '';
};

export const getConfiguredRazorpaySettings = async () => {
  const config = await getConfiguredRazorpay();
  return config.settings || {};
};

export const createConfiguredRazorpayOrder = async ({ amount, currency, receipt, notes = {} }) => {
  const auth = await getConfiguredRazorpayAuth();
  const normalizedCurrency = currency.toUpperCase();
  const orderPayload = {
    amount: toSubunits(amount, normalizedCurrency),
    currency: normalizedCurrency,
    receipt,
    notes,
  };

  const response = await axios.post(`${RAZORPAY_API_URL}/orders`, orderPayload, {
    auth: {
      username: auth.username,
      password: auth.password,
    },
    headers: {
      'Content-Type': 'application/json',
    },
  });

  return {
    ...response.data,
    keyId: auth.keyId,
    settings: auth.settings,
    configSource: auth.source,
  };
};

export const fetchRazorpayPayment = async (paymentId) => {
  const response = await axios.get(`${RAZORPAY_API_URL}/payments/${paymentId}`, {
    auth: getRazorpayAuth(),
  });

  return response.data;
};

export const fetchConfiguredRazorpayPayment = async (paymentId) => {
  const auth = await getConfiguredRazorpayAuth();
  const response = await axios.get(`${RAZORPAY_API_URL}/payments/${paymentId}`, {
    auth: {
      username: auth.username,
      password: auth.password,
    },
  });

  return response.data;
};

export const verifyRazorpaySignature = ({ orderId, paymentId, signature }) => {
  const keySecret = getRazorpayKeySecret();

  if (!keySecret) {
    throw new Error('Razorpay credentials are not configured');
  }

  const expectedSignature = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const expectedBuffer = Buffer.from(expectedSignature);
  const receivedBuffer = Buffer.from(signature || '');

  return (
    expectedBuffer.length === receivedBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
  );
};

export const verifyConfiguredRazorpaySignature = async ({ orderId, paymentId, signature }) => {
  const config = await getConfiguredRazorpay();
  const keySecret = config.keySecret;

  if (!keySecret) {
    throw new Error('Razorpay credentials are not configured');
  }

  const expectedSignature = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const expectedBuffer = Buffer.from(expectedSignature);
  const receivedBuffer = Buffer.from(signature || '');

  return (
    expectedBuffer.length === receivedBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
  );
};

export const verifyRazorpayPayment = async ({
  orderId,
  paymentId,
  signature,
  expectedAmount,
  expectedCurrency,
}) => {
  const isSignatureValid = verifyRazorpaySignature({ orderId, paymentId, signature });

  if (!isSignatureValid) {
    throw new Error('Invalid Razorpay payment signature');
  }

  const payment = await fetchRazorpayPayment(paymentId);
  const expectedSubunitAmount = toSubunits(expectedAmount, expectedCurrency);

  if (payment.order_id !== orderId) {
    throw new Error('Razorpay payment does not match the order');
  }

  if (payment.amount !== expectedSubunitAmount) {
    throw new Error('Razorpay payment amount does not match the selected plan');
  }

  if ((payment.currency || '').toUpperCase() !== expectedCurrency.toUpperCase()) {
    throw new Error('Razorpay payment currency does not match the selected plan');
  }

  if (!['captured', 'authorized'].includes(payment.status)) {
    throw new Error('Razorpay payment is not successful');
  }

  return payment;
};

export const verifyConfiguredRazorpayPayment = async ({
  orderId,
  paymentId,
  signature,
  expectedAmount,
  expectedCurrency,
}) => {
  const isSignatureValid = await verifyConfiguredRazorpaySignature({ orderId, paymentId, signature });

  if (!isSignatureValid) {
    throw new Error('Invalid Razorpay payment signature');
  }

  const payment = await fetchConfiguredRazorpayPayment(paymentId);
  const expectedSubunitAmount = toSubunits(expectedAmount, expectedCurrency);

  if (payment.order_id !== orderId) {
    throw new Error('Razorpay payment does not match the order');
  }

  if (payment.amount !== expectedSubunitAmount) {
    throw new Error('Razorpay payment amount does not match the selected plan');
  }

  if ((payment.currency || '').toUpperCase() !== expectedCurrency.toUpperCase()) {
    throw new Error('Razorpay payment currency does not match the selected plan');
  }

  if (!['captured', 'authorized'].includes(payment.status)) {
    throw new Error('Razorpay payment is not successful');
  }

  return payment;
};

export const chargeSavedRazorpayToken = async ({
  amount,
  currency,
  customerId,
  token,
  email,
  contact,
  orderId,
  description = 'Recurring subscription charge',
}) => {
  const auth = await getConfiguredRazorpayAuth();
  const payload = {
    email,
    contact,
    amount: toSubunits(amount, currency),
    currency: currency.toUpperCase(),
    customer_id: customerId,
    token: token,
    recurring: '1',
    description,
  };

  if (orderId) {
    payload.order_id = orderId;
  }

  const response = await axios.post(`${RAZORPAY_API_URL}/payments`, payload, {
    auth: {
      username: auth.username,
      password: auth.password,
    },
    headers: {
      'Content-Type': 'application/json',
    },
  });

  return response.data;
};

