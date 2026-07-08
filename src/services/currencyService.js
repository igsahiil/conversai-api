import axios from 'axios';

const BASE_CURRENCY = 'INR';
const DEFAULT_PROVIDER_URL = 'https://open.er-api.com/v6/latest/INR';
const CACHE_TTL_MS = Number(process.env.CURRENCY_RATE_CACHE_TTL_MS || 60 * 60 * 1000);
const STALE_TTL_MS = Number(process.env.CURRENCY_RATE_STALE_TTL_MS || 24 * 60 * 60 * 1000);
const DEFAULT_DISPLAY_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'];

let cachedRates = null;

const normalizeCurrency = (currency) => String(currency || BASE_CURRENCY).trim().toUpperCase();

const getDisplayCurrencyAllowlist = () => {
  const configured = process.env.DISPLAY_CURRENCIES || process.env.SUPPORTED_DISPLAY_CURRENCIES || '';
  const currencies = configured
    .split(',')
    .map(normalizeCurrency)
    .filter((currency) => /^[A-Z]{3}$/.test(currency));

  return [...new Set(['INR', ...(currencies.length ? currencies : DEFAULT_DISPLAY_CURRENCIES)])];
};

const buildFallbackRates = () => ({
  base: BASE_CURRENCY,
  rates: { INR: 1 },
  supportedCurrencies: ['INR'],
  fetchedAt: null,
  stale: true,
  provider: 'fallback',
});

const parseProviderResponse = (payload) => {
  const rates = payload?.rates || payload?.conversion_rates || {};
  const normalizedRates = Object.fromEntries(
    Object.entries(rates)
      .map(([currency, rate]) => [normalizeCurrency(currency), Number(rate)])
      .filter(([currency, rate]) => /^[A-Z]{3}$/.test(currency) && Number.isFinite(rate) && rate > 0)
  );

  normalizedRates.INR = 1;
  const displayCurrencies = getDisplayCurrencyAllowlist();
  const displayRates = Object.fromEntries(
    displayCurrencies
      .filter((currency) => normalizedRates[currency])
      .map((currency) => [currency, normalizedRates[currency]])
  );

  return {
    base: BASE_CURRENCY,
    rates: displayRates,
    supportedCurrencies: displayCurrencies.filter((currency) => displayRates[currency]),
    fetchedAt: new Date().toISOString(),
    stale: false,
    provider: process.env.CURRENCY_RATE_PROVIDER_NAME || 'open.er-api.com',
  };
};

export const getCurrencyRates = async ({ force = false } = {}) => {
  const now = Date.now();
  if (!force && cachedRates && now - cachedRates.cachedAt < CACHE_TTL_MS) {
    return cachedRates.data;
  }

  const providerUrl = process.env.CURRENCY_RATE_PROVIDER_URL || DEFAULT_PROVIDER_URL;
  const apiKey = process.env.CURRENCY_RATE_API_KEY;
  const url = apiKey
    ? providerUrl.replace('{API_KEY}', encodeURIComponent(apiKey)).replace('{BASE}', BASE_CURRENCY)
    : providerUrl.replace('{BASE}', BASE_CURRENCY);

  try {
    const response = await axios.get(url, { timeout: 8000 });
    const data = parseProviderResponse(response.data);
    cachedRates = { cachedAt: now, data };
    return data;
  } catch (error) {
    if (cachedRates && now - cachedRates.cachedAt < STALE_TTL_MS) {
      return { ...cachedRates.data, stale: true, providerError: error.message };
    }
    return { ...buildFallbackRates(), providerError: error.message };
  }
};

export const isSupportedCurrency = async (currency) => {
  const normalizedCurrency = normalizeCurrency(currency);
  const rates = await getCurrencyRates();
  return Boolean(rates.rates[normalizedCurrency]);
};

export const convertToINR = async (amount, currency) => {
  const numericAmount = Number(amount);
  const normalizedCurrency = normalizeCurrency(currency);
  const rates = await getCurrencyRates();
  const rate = rates.rates[normalizedCurrency];

  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error('Invalid currency amount');
  }
  if (!rate) {
    throw new Error(`Unsupported currency: ${normalizedCurrency}`);
  }

  return {
    baseCurrency: BASE_CURRENCY,
    paymentCurrency: normalizedCurrency,
    paymentAmount: Number(numericAmount.toFixed(2)),
    rate,
    baseAmount: Number((numericAmount / rate).toFixed(2)),
    ratesFetchedAt: rates.fetchedAt,
    ratesStale: rates.stale,
  };
};

export const convertFromINR = async (amount, currency) => {
  const numericAmount = Number(amount);
  const normalizedCurrency = normalizeCurrency(currency);
  const rates = await getCurrencyRates();
  const rate = rates.rates[normalizedCurrency];

  if (!Number.isFinite(numericAmount)) {
    throw new Error('Invalid INR amount');
  }
  if (!rate) {
    throw new Error(`Unsupported currency: ${normalizedCurrency}`);
  }

  return Number((numericAmount * rate).toFixed(2));
};

export const getBaseCurrency = () => BASE_CURRENCY;
export const normalizeCurrencyCode = normalizeCurrency;
