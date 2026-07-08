import crypto from 'crypto';
import BillingInvoice from '../models/BillingInvoice.js';
import PaymentAttempt from '../models/PaymentAttempt.js';
import PaymentMethod from '../models/PaymentMethod.js';
import Subscription from '../models/Subscription.js';
import Client from '../models/Client.js';
import logger from '../utils/logger.js';
import paymentConfig from '../config/payment.js';
import {
  createConfiguredRazorpayOrder,
  getConfiguredRazorpaySettings,
  chargeSavedRazorpayToken,
} from '../utils/razorpay.js';

const invoiceNumber = () => `INV-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
const addDays = (date, days) => new Date(new Date(date).getTime() + days * 24 * 60 * 60 * 1000);

export const gatewayAdapters = {
  razorpay: {
    async chargeSavedMethod({ invoice, paymentMethod, idempotencyKey }) {
      if (!paymentMethod?.externalMethodId || !paymentMethod?.externalCustomerId) {
        return {
          status: 'requires_action',
          externalOrderId: `rzp_order_${invoice._id}`,
          message: 'Razorpay customer token or ID not available',
          idempotencyKey,
        };
      }

      try {
        const razorpaySettings = await getConfiguredRazorpaySettings();
        const receiptPrefix = razorpaySettings.receiptPrefix || paymentConfig.orderReceiptPrefix || 'rcpt';
        const receipt = `${receiptPrefix}_auto_${invoice._id}_${Date.now()}`.slice(0, 40);

        const order = await createConfiguredRazorpayOrder({
          amount: invoice.totalAmount,
          currency: invoice.currency || 'INR',
          receipt,
          notes: {
            invoiceId: invoice._id.toString(),
            subscriptionId: invoice.subscriptionId?.toString(),
            clientId: invoice.clientId.toString(),
            autoPay: 'true',
          },
        });

        const client = await Client.findById(invoice.clientId);
        const email = paymentMethod.billingDetails?.email || client?.email || 'billing@conversai.in';
        const contact = paymentMethod.billingDetails?.phone || client?.phone || '9999999999';

        const paymentResult = await chargeSavedRazorpayToken({
          amount: invoice.totalAmount,
          currency: invoice.currency || 'INR',
          customerId: paymentMethod.externalCustomerId,
          token: paymentMethod.externalMethodId,
          email,
          contact,
          orderId: order.id,
          description: `Auto-payment for invoice ${invoice.invoiceNumber}`,
        });

        if (['captured', 'authorized'].includes(paymentResult.status)) {
          return {
            status: 'succeeded',
            externalOrderId: order.id,
            externalPaymentId: paymentResult.id,
            message: 'Razorpay auto-charge succeeded',
            gatewayResponse: paymentResult,
          };
        } else {
          return {
            status: 'failed',
            externalOrderId: order.id,
            message: `Razorpay payment failed with status: ${paymentResult.status}`,
            gatewayResponse: paymentResult,
          };
        }
      } catch (error) {
        logger.error(`Razorpay auto-charge error for invoice ${invoice._id}: ${error.message}`);
        return {
          status: 'failed',
          message: error.response?.data?.error?.description || error.message,
        };
      }
    },
    verifyWebhook() {
      return true;
    },
  },
  stripe: {
    async chargeSavedMethod() {
      throw new Error('Stripe provider is not configured');
    },
    verifyWebhook() {
      return true;
    },
  },
  paypal: {
    async chargeSavedMethod() {
      throw new Error('PayPal provider is not configured');
    },
    verifyWebhook() {
      return true;
    },
  },
  manual: {
    async chargeSavedMethod() {
      return { status: 'requires_action', message: 'Manual payment required' };
    },
    verifyWebhook() {
      return true;
    },
  },
  bank_transfer: {
    async chargeSavedMethod() {
      return { status: 'requires_action', message: 'Bank transfer pending' };
    },
    verifyWebhook() {
      return true;
    },
  },
};

export const getGatewayAdapter = (provider) => gatewayAdapters[provider] || gatewayAdapters.manual;

export const createSubscriptionInvoice = async ({ subscription, idempotencyKey, dueDate = new Date() }) => {
  const amount = Number(subscription.billing?.amount || 0);
  const currency = subscription.billing?.currency || 'INR';
  const key = idempotencyKey || `sub:${subscription._id}:${subscription.currentPeriodStart?.toISOString()}:${subscription.currentPeriodEnd?.toISOString()}`;

  const existing = await BillingInvoice.findOne({ idempotencyKey: key });
  if (existing) return existing;

  return BillingInvoice.create({
    clientId: subscription.clientId,
    subscriptionId: subscription._id,
    planId: subscription.planId,
    invoiceNumber: invoiceNumber(),
    idempotencyKey: key,
    status: 'open',
    amount,
    taxAmount: 0,
    totalAmount: amount,
    currency,
    periodStart: subscription.currentPeriodStart,
    periodEnd: subscription.currentPeriodEnd,
    dueDate,
    provider: subscription.billing?.paymentMethod || 'manual',
  });
};

export const attemptInvoicePayment = async ({ invoice, paymentMethod, provider }) => {
  const selectedProvider = provider || paymentMethod?.provider || invoice.provider || 'manual';
  const adapter = getGatewayAdapter(selectedProvider);
  const attemptKey = `invoice:${invoice._id}:attempt:${invoice.retryCount || 0}:${selectedProvider}`;

  const existing = await PaymentAttempt.findOne({ idempotencyKey: attemptKey });
  if (existing) return existing;

  let attempt = await PaymentAttempt.create({
    invoiceId: invoice._id,
    clientId: invoice.clientId,
    subscriptionId: invoice.subscriptionId,
    paymentMethodId: paymentMethod?._id,
    provider: selectedProvider,
    amount: invoice.totalAmount,
    currency: invoice.currency,
    idempotencyKey: attemptKey,
    status: 'processing',
  });

  try {
    const result = await adapter.chargeSavedMethod({
      invoice,
      paymentMethod,
      idempotencyKey: attemptKey,
    });

    attempt.status = result.status === 'processing' ? 'processing' : result.status;
    attempt.externalOrderId = result.externalOrderId;
    attempt.externalPaymentId = result.externalPaymentId;
    attempt.gatewayResponse = result;
    if (attempt.status === 'succeeded') attempt.settledAt = new Date();
    await attempt.save();

    if (attempt.status === 'succeeded') {
      await markInvoicePaid({ invoice, attempt });
    } else if (attempt.status === 'failed') {
      await markInvoiceFailed({ invoice, reason: result.message || 'Payment failed' });
    }

    return attempt;
  } catch (error) {
    attempt.status = 'failed';
    attempt.failureReason = error.message;
    attempt.settledAt = new Date();
    await attempt.save();
    await markInvoiceFailed({ invoice, reason: error.message });
    return attempt;
  }
};

export const markInvoicePaid = async ({ invoice, attempt, paidAt = new Date() }) => {
  const subscription = invoice.subscriptionId ? await Subscription.findById(invoice.subscriptionId) : null;

  invoice.status = 'paid';
  invoice.paidAt = paidAt;
  invoice.failureReason = '';
  await invoice.save();

  if (attempt) {
    attempt.status = 'succeeded';
    attempt.settledAt = paidAt;
    await attempt.save();
  }

  if (subscription) {
    await subscription.addPayment({
      amount: invoice.totalAmount,
      currency: invoice.currency,
      status: 'paid',
      paymentMethod: invoice.provider || 'manual',
      transactionId: attempt?.externalPaymentId || attempt?._id?.toString() || invoice._id.toString(),
      paidAt,
      description: `Subscription invoice ${invoice.invoiceNumber}`,
    });
    await subscription.renew();
  }

  return invoice;
};

export const markInvoiceFailed = async ({ invoice, reason }) => {
  invoice.status = 'failed';
  invoice.failedAt = new Date();
  invoice.failureReason = reason;
  invoice.retryCount = Number(invoice.retryCount || 0) + 1;
  invoice.nextRetryAt = addDays(new Date(), Math.min(invoice.retryCount, 5));
  await invoice.save();

  if (invoice.subscriptionId) {
    const subscription = await Subscription.findById(invoice.subscriptionId);
    if (subscription) {
      subscription.status = invoice.retryCount >= 3 ? 'suspended' : 'past_due';
      subscription.billing.paymentStatus = 'failed';
      await subscription.save();
    }
  }

  return invoice;
};

export const runAutoRenewal = async () => {
  const now = new Date();
  const subscriptions = await Subscription.find({
    status: { $in: ['active', 'trial', 'past_due'] },
    'billing.nextBillingDate': { $lte: now },
  }).limit(100);

  const results = [];

  for (const subscription of subscriptions) {
    try {
      const client = await Client.findById(subscription.clientId);
      if (!client || client.status === 'suspended') continue;

      const paymentMethod = await PaymentMethod.findOne({
        clientId: subscription.clientId,
        isDefault: true,
        status: 'active',
      });

      const idempotencyKey = crypto
        .createHash('sha256')
        .update(`${subscription._id}:${subscription.billing.nextBillingDate?.toISOString()}`)
        .digest('hex');
      const invoice = await createSubscriptionInvoice({ subscription, idempotencyKey });
      const attempt = await attemptInvoicePayment({
        invoice,
        paymentMethod,
        provider: paymentMethod?.provider || subscription.billing.paymentMethod,
      });
      results.push({ subscriptionId: subscription._id, invoiceId: invoice._id, attemptId: attempt._id, status: attempt.status });
    } catch (error) {
      logger.error(`Auto renewal error for subscription ${subscription._id}: ${error.message}`);
      results.push({ subscriptionId: subscription._id, status: 'failed', error: error.message });
    }
  }

  return results;
};

export default {
  gatewayAdapters,
  getGatewayAdapter,
  createSubscriptionInvoice,
  attemptInvoicePayment,
  markInvoicePaid,
  markInvoiceFailed,
  runAutoRenewal,
};
