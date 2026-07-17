import Subscription from '../models/Subscription.js';
import Plan from '../models/Plan.js';
import Client from '../models/Client.js';
import User from '../models/User.js';
import paymentConfig from '../config/payment.js';
import logger from '../utils/logger.js';
import PaymentProviderConfig from '../models/PaymentProviderConfig.js';
import PaymentAttempt from '../models/PaymentAttempt.js';
import BillingInvoice from '../models/BillingInvoice.js';
import {
  createConfiguredRazorpayOrder as createGatewayOrder,
  getRazorpayKeyId,
  getConfiguredRazorpayKeyId,
  getConfiguredRazorpaySettings,
  getPlanAmount,
  getPlanCurrency,
  verifyConfiguredRazorpayPayment as verifyRazorpayPayment,
} from '../utils/razorpay.js';

// @desc    Get all plans
// @route   GET /api/v1/subscriptions/plans
// @access  Public
export const getPlans = async (req, res, next) => {
  try {
    const plans = await Plan.find({ isActive: true }).sort({ order: 1 });

    res.status(200).json({
      success: true,
      count: plans.length,
      data: plans,
    });
  } catch (error) {
    logger.error(`Get plans error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single plan
// @route   GET /api/v1/subscriptions/plans/:id
// @access  Public
export const getPlan = async (req, res, next) => {
  try {
    const plan = await Plan.findById(req.params.id);

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Plan not found',
      });
    }

    res.status(200).json({
      success: true,
      data: plan,
    });
  } catch (error) {
    logger.error(`Get plan error: ${error.message}`);
    next(error);
  }
};

// @desc    Get public enabled payment methods
// @route   GET /api/v1/subscriptions/payment-methods
// @access  Public
export const getPublicPaymentMethods = async (req, res, next) => {
  try {
    const providers = await PaymentProviderConfig.find({
      enabled: true,
      isConfigured: true,
    }).sort({ provider: 1 });

    const data = providers.map((provider) => {
      const settings = provider.settings instanceof Map ? Object.fromEntries(provider.settings) : provider.settings || {};
      const methodLabels = {
        all: ['Cards', 'UPI', 'Netbanking', 'Wallets'],
        card_upi_netbanking: ['Cards', 'UPI', 'Netbanking'],
        upi_only: ['UPI'],
        card_only: ['Cards'],
      };

      return {
        provider: provider.provider,
        displayName: provider.displayName,
        mode: provider.mode,
        checkoutType: provider.provider === 'razorpay'
          ? 'online'
          : ['manual', 'bank_transfer'].includes(provider.provider)
            ? 'offline'
            : 'unsupported',
        isOnlinePayable: provider.provider === 'razorpay',
        methods: provider.provider === 'razorpay'
          ? methodLabels[settings.allowedMethods || 'all'] || methodLabels.all
          : provider.provider === 'bank_transfer'
            ? ['Bank transfer']
            : provider.provider === 'manual'
              ? ['Manual approval']
              : [provider.displayName],
        currency: settings.currency || 'INR',
        themeColor: settings.themeColor || '#047857',
        instructions: ['manual', 'bank_transfer'].includes(provider.provider)
          ? settings.instructions || settings.paymentInstructions || ''
          : '',
      };
    });

    if (!data.length && getRazorpayKeyId()) {
      const fallbackMode = process.env.RAZORPAY_MODE || (process.env.NODE_ENV === 'production' ? 'live' : 'test');
      data.push({
        provider: 'razorpay',
        displayName: 'Razorpay',
        mode: fallbackMode,
        checkoutType: 'online',
        isOnlinePayable: true,
        methods: ['Cards', 'UPI', 'Netbanking', 'Wallets'],
        currency: 'INR',
        themeColor: paymentConfig.checkoutThemeColor || '#047857',
        source: 'env',
      });
    }

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    logger.error(`Get payment methods error: ${error.message}`);
    next(error);
  }
};

// @desc    Create Razorpay order for signup
// @route   POST /api/v1/subscriptions/razorpay/order
// @access  Public
export const createRazorpayOrder = async (req, res, next) => {
  try {
    const { planId, billingCycle, phoneNumber, name } = req.body;

    if (phoneNumber) {
      const existingUser = await User.findOne({ phoneNumber });

      if (existingUser) {
        return res.status(400).json({
          success: false,
          message: 'User with this phone number already exists',
        });
      }
    }

    const plan = await Plan.findOne({ _id: planId, isActive: true });

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Plan not found',
      });
    }

    if (plan.name === 'Free' && billingCycle === 'yearly') {
      return res.status(400).json({
        success: false,
        message: 'Yearly billing is not available for the Trial plan',
      });
    }

    const amount = getPlanAmount(plan, billingCycle);
    const currency = getPlanCurrency(plan);

    if (amount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'This plan does not require online payment',
      });
    }

    const razorpaySettings = await getConfiguredRazorpaySettings();
    const receiptPrefix = razorpaySettings.receiptPrefix || paymentConfig.orderReceiptPrefix;
    const receipt = `${receiptPrefix}_${Date.now()}`.slice(0, 40);
    const order = await createGatewayOrder({
      amount,
      currency: razorpaySettings.currency || currency,
      receipt,
      notes: {
        planId: plan._id.toString(),
        planName: plan.name,
        billingCycle,
        phoneNumber: phoneNumber || '',
        customerName: name || '',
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
        plan: {
          id: plan._id,
          name: plan.name,
          displayName: plan.displayName,
          billingCycle,
          amount,
          currency,
        },
      },
    });
  } catch (error) {
    const gatewayMessage = error.response?.data?.error?.description;
    logger.error(`Create Razorpay order error: ${gatewayMessage || error.message}`);

    if (gatewayMessage) {
      return res.status(502).json({
        success: false,
        message: gatewayMessage,
      });
    }

    next(error);
  }
};

// @desc    Create plan (Admin only)
// @route   POST /api/v1/subscriptions/plans
// @access  Private/Admin
export const createPlan = async (req, res, next) => {
  try {
    const plan = await Plan.create(req.body);

    logger.info(`Plan created: ${plan.name}`);

    res.status(201).json({
      success: true,
      message: 'Plan created successfully',
      data: plan,
    });
  } catch (error) {
    logger.error(`Create plan error: ${error.message}`);
    next(error);
  }
};

// @desc    Update plan (Admin only)
// @route   PUT /api/v1/subscriptions/plans/:id
// @access  Private/Admin
export const updatePlan = async (req, res, next) => {
  try {
    const plan = await Plan.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true,
    });

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Plan not found',
      });
    }

    logger.info(`Plan updated: ${plan.name}`);

    res.status(200).json({
      success: true,
      message: 'Plan updated successfully',
      data: plan,
    });
  } catch (error) {
    logger.error(`Update plan error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete plan (Admin only)
// @route   DELETE /api/v1/subscriptions/plans/:id
// @access  Private/Admin
export const deletePlan = async (req, res, next) => {
  try {
    const plan = await Plan.findById(req.params.id);

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Plan not found',
      });
    }

    // Check if any active subscriptions use this plan
    const activeSubscriptions = await Subscription.countDocuments({
      planId: req.params.id,
      status: { $in: ['active', 'trial'] },
    });

    if (activeSubscriptions > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete plan. ${activeSubscriptions} active subscription(s) are using this plan.`,
      });
    }

    await plan.deleteOne();

    logger.info(`Plan deleted: ${plan.name}`);

    res.status(200).json({
      success: true,
      message: 'Plan deleted successfully',
      data: {},
    });
  } catch (error) {
    logger.error(`Delete plan error: ${error.message}`);
    next(error);
  }
};

// @desc    Get current user's subscription
// @route   GET /api/v1/subscriptions/my-subscription
// @access  Private
export const getMySubscription = async (req, res, next) => {
  try {
    const client = await Client.findOne({ userId: req.user._id });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    const subscription = await Subscription.findOne({
      clientId: client._id,
      status: { $in: ['active', 'trial', 'past_due'] },
    })
      .populate('planId')
      .sort({ createdAt: -1 });

    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: 'No active subscription found',
      });
    }

    // Check expiration
    const expirationCheck = subscription.checkExpiration();
    if (expirationCheck.expired) {
      subscription.status = 'expired';
      await subscription.save();
    }

    // Get usage limits
    const messagesLimit = await subscription.checkUsageLimit('messages');
    const conversationsLimit = await subscription.checkUsageLimit('conversations');

    res.status(200).json({
      success: true,
      data: {
        subscription,
        limits: {
          messages: messagesLimit,
          conversations: conversationsLimit,
        },
        daysRemaining: subscription.daysRemaining,
        isTrial: subscription.isTrial,
        isActive: subscription.isActive,
      },
    });
  } catch (error) {
    logger.error(`Get my subscription error: ${error.message}`);
    next(error);
  }
};

// @desc    Get client invoices
// @route   GET /api/v1/subscriptions/my-invoices
// @access  Private
export const getMyInvoices = async (req, res, next) => {
  try {
    const client = await Client.findOne({ userId: req.user._id });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client profile not found',
      });
    }

    const invoices = await BillingInvoice.find({ clientId: client._id }).sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      data: invoices,
    });
  } catch (error) {
    logger.error(`Get my invoices error: ${error.message}`);
    next(error);
  }
};

// @desc    Create subscription
// @route   POST /api/v1/subscriptions
// @access  Private
export const createSubscription = async (req, res, next) => {
  try {
    const { planId, billingCycle } = req.body;

    const client = await Client.findOne({ userId: req.user._id });

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check if active subscription exists
    const existingSubscription = await Subscription.findOne({
      clientId: client._id,
      status: { $in: ['active', 'trial'] },
    });

    if (existingSubscription) {
      return res.status(400).json({
        success: false,
        message: 'You already have an active subscription',
      });
    }

    const plan = await Plan.findById(planId);

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Plan not found',
      });
    }

    if (plan.name === 'Free' && billingCycle === 'yearly') {
      return res.status(400).json({
        success: false,
        message: 'Yearly billing is not available for the Trial plan',
      });
    }

    // Calculate period dates
    const now = new Date();
    const periodEnd = new Date();
    
    if (billingCycle === 'yearly') {
      periodEnd.setFullYear(periodEnd.getFullYear() + 1);
    } else {
      periodEnd.setMonth(periodEnd.getMonth() + 1);
    }

    // Check if trial is available
    const trialDays = plan.trialDays || 0;
    let trialStart = null;
    let trialEnd = null;
    let status = 'active';

    if (trialDays > 0) {
      trialStart = now;
      trialEnd = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);
      status = 'trial';
    }

    const subscription = await Subscription.create({
      clientId: client._id,
      userId: req.user._id,
      planId: plan._id,
      status,
      billingCycle,
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      trialStart,
      trialEnd,
      billing: {
        amount: billingCycle === 'yearly' ? plan.price.yearly : plan.price.monthly,
        currency: plan.price.currency,
        nextBillingDate: trialEnd || periodEnd,
        paymentStatus: trialDays > 0 ? 'pending' : 'pending',
      },
    });

    logger.info(`Subscription created for client ${client.name}: ${plan.name}`);

    res.status(201).json({
      success: true,
      message: 'Subscription created successfully',
      data: subscription,
    });
  } catch (error) {
    logger.error(`Create subscription error: ${error.message}`);
    next(error);
  }
};

// @desc    Upgrade/Downgrade subscription
// @route   PUT /api/v1/subscriptions/:id/change-plan
// @access  Private
export const changePlan = async (req, res, next) => {
  try {
    const { newPlanId, razorpay_payment_id, razorpay_order_id, razorpay_signature } = req.body;

    const subscription = await Subscription.findById(req.params.id);

    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: 'Subscription not found',
      });
    }

    // Verify ownership
    const client = await Client.findOne({ 
      _id: subscription.clientId,
      userId: req.user._id 
    });

    if (!client) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this subscription',
      });
    }

    const newPlan = await Plan.findById(newPlanId);

    if (!newPlan) {
      return res.status(404).json({
        success: false,
        message: 'New plan not found',
      });
    }

    const oldPlan = await Plan.findById(subscription.planId);

    // Calculate prorated remaining amount
    const now = new Date();
    const currentPeriodStart = new Date(subscription.currentPeriodStart);
    const currentPeriodEnd = new Date(subscription.currentPeriodEnd);

    const totalPeriodMs = currentPeriodEnd.getTime() - currentPeriodStart.getTime();
    const remainingMs = currentPeriodEnd.getTime() - now.getTime();

    let remainingFraction = totalPeriodMs > 0 ? remainingMs / totalPeriodMs : 0;
    remainingFraction = Math.max(0, Math.min(1, remainingFraction));

    const oldPrice = subscription.billingCycle === 'yearly' ? oldPlan.price.yearly : oldPlan.price.monthly;
    const newPrice = subscription.billingCycle === 'yearly' ? newPlan.price.yearly : newPlan.price.monthly;

    const priceDifference = newPrice - oldPrice;
    let proratedAmount = 0;

    if (priceDifference > 0) {
      proratedAmount = Number((priceDifference * remainingFraction).toFixed(2));
    }

    // Razorpay requires a minimum amount of 1.00 for transactions
    if (proratedAmount < 1.00) {
      proratedAmount = 0;
    }

    if (proratedAmount > 0) {
      if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature) {
        // Try creating a Razorpay order first
        try {
          const razorpaySettings = await getConfiguredRazorpaySettings();
          const keyId = await getConfiguredRazorpayKeyId();
          if (!keyId) {
            throw new Error('Razorpay key ID is not configured');
          }

          const receiptPrefix = razorpaySettings.receiptPrefix || paymentConfig.orderReceiptPrefix || 'rcpt';
          const receipt = `${receiptPrefix}_upgrade_${subscription._id}_${Date.now()}`.slice(0, 40);
          
          const order = await createGatewayOrder({
            amount: proratedAmount,
            currency: razorpaySettings.currency || subscription.billing?.currency || 'INR',
            receipt,
            notes: {
              subscriptionId: subscription._id.toString(),
              planId: newPlan._id.toString(),
              planName: newPlan.name,
              billingCycle: subscription.billingCycle,
              upgrade: 'true',
              clientId: client._id.toString()
            },
          });

          return res.status(200).json({
            success: true,
            requiresPayment: true,
            amount: proratedAmount,
            currency: order.currency,
            paymentData: {
              keyId: order.keyId || keyId,
              orderId: order.id,
              amount: order.amount,
              currency: order.currency,
              themeColor: razorpaySettings.themeColor || paymentConfig.checkoutThemeColor || '#047857',
            }
          });
        } catch (razorpayError) {
          logger.warn(`Could not create Razorpay order for upgrade, falling back to manual billing: ${razorpayError.message}`);
          
          // Fallback to manual billing: upgrade plan but mark billing as pending
          subscription.planId = newPlan._id;
          subscription.billing.amount = subscription.billingCycle === 'yearly' 
            ? newPlan.price.yearly 
            : newPlan.price.monthly;
          subscription.billing.paymentStatus = 'pending';
          await subscription.save();

          // Sync Client
          client.plan = newPlan.name;
          client.usageLimit = newPlan.features.messagesPerMonth === -1
            ? 999999999
            : newPlan.features.messagesPerMonth;
          await client.save();

          const invoiceNumber = `INV-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
          await BillingInvoice.create({
            clientId: client._id,
            subscriptionId: subscription._id,
            planId: newPlan._id,
            invoiceNumber,
            idempotencyKey: `upgrade_offline:${subscription._id}:${Date.now()}`,
            status: 'open',
            amount: proratedAmount,
            taxAmount: 0,
            totalAmount: proratedAmount,
            currency: subscription.billing?.currency || 'INR',
            periodStart: now,
            periodEnd: currentPeriodEnd,
            dueDate: now,
            provider: 'manual',
          });

          return res.status(200).json({
            success: true,
            requiresPayment: false,
            message: `Plan upgraded to ${newPlan.displayName || newPlan.name}. A prorated outstanding payment of ${proratedAmount} is due.`,
            data: subscription,
          });
        }
      }

      // If payment details are present, verify them
      try {
        await verifyRazorpayPayment({
          orderId: razorpay_order_id,
          paymentId: razorpay_payment_id,
          signature: razorpay_signature,
          expectedAmount: proratedAmount,
          expectedCurrency: subscription.billing?.currency || 'INR',
        });
      } catch (error) {
        logger.warn(`Payment verification failed for client ${client.name} upgrade: ${error.message}`);
        return res.status(400).json({
          success: false,
          message: error.message || 'Payment verification failed',
        });
      }

      // Record payment
      await subscription.addPayment({
        amount: proratedAmount,
        currency: subscription.billing?.currency || 'INR',
        status: 'paid',
        paymentMethod: 'razorpay',
        transactionId: razorpay_payment_id,
        description: `Upgrade prorated payment to ${newPlan.displayName || newPlan.name}`,
      });

      // Create BillingInvoice
      const invoiceNumber = `INV-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      await BillingInvoice.create({
        clientId: client._id,
        subscriptionId: subscription._id,
        planId: newPlan._id,
        invoiceNumber,
        idempotencyKey: `upgrade:${subscription._id}:${razorpay_payment_id}`,
        status: 'paid',
        amount: proratedAmount,
        taxAmount: 0,
        totalAmount: proratedAmount,
        currency: subscription.billing?.currency || 'INR',
        periodStart: now,
        periodEnd: currentPeriodEnd,
        dueDate: now,
        paidAt: now,
        provider: 'razorpay',
      });
    }

    // Actually update plan fields
    subscription.planId = newPlan._id;
    subscription.billing.amount = subscription.billingCycle === 'yearly' 
      ? newPlan.price.yearly 
      : newPlan.price.monthly;
    subscription.billing.paymentStatus = 'paid';

    await subscription.save();

    // Sync Client
    client.plan = newPlan.name;
    client.usageLimit = newPlan.features.messagesPerMonth === -1
      ? 999999999
      : newPlan.features.messagesPerMonth;
    await client.save();

    logger.info(`Subscription plan changed from ${oldPlan.name} to ${newPlan.name} for client ${client.name}`);

    res.status(200).json({
      success: true,
      message: `Plan changed from ${oldPlan.name} to ${newPlan.name}`,
      data: subscription,
    });
  } catch (error) {
    logger.error(`Change plan error: ${error.message}`);
    next(error);
  }
};

// @desc    Cancel subscription
// @route   PUT /api/v1/subscriptions/:id/cancel
// @access  Private
export const cancelSubscription = async (req, res, next) => {
  try {
    const { immediately } = req.body;

    const subscription = await Subscription.findById(req.params.id);

    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: 'Subscription not found',
      });
    }

    // Verify ownership
    const client = await Client.findOne({ 
      _id: subscription.clientId,
      userId: req.user._id 
    });

    if (!client) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to cancel this subscription',
      });
    }

    await subscription.cancel(immediately);

    logger.info(`Subscription cancelled for client ${client.name}`);

    res.status(200).json({
      success: true,
      message: immediately 
        ? 'Subscription cancelled immediately' 
        : 'Subscription will be cancelled at the end of the current period',
      data: subscription,
    });
  } catch (error) {
    logger.error(`Cancel subscription error: ${error.message}`);
    next(error);
  }
};

// @desc    Renew subscription
// @route   PUT /api/v1/subscriptions/:id/renew
// @access  Private
export const renewSubscription = async (req, res, next) => {
  try {
    const subscription = await Subscription.findById(req.params.id);

    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: 'Subscription not found',
      });
    }

    // Verify ownership
    const client = await Client.findOne({ 
      _id: subscription.clientId,
      userId: req.user._id 
    });

    if (!client) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to renew this subscription',
      });
    }

    await subscription.renew();

    logger.info(`Subscription renewed for client ${client.name}`);

    res.status(200).json({
      success: true,
      message: 'Subscription renewed successfully',
      data: subscription,
    });
  } catch (error) {
    logger.error(`Renew subscription error: ${error.message}`);
    next(error);
  }
};

// @desc    Add payment to subscription
// @route   POST /api/v1/subscriptions/:id/payment
// @access  Private
export const addPayment = async (req, res, next) => {
  try {
    const { amount, transactionId, paymentMethod = 'manual', invoiceUrl } = req.body;

    const subscription = await Subscription.findById(req.params.id);

    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: 'Subscription not found',
      });
    }

    // Verify ownership
    const client = await Client.findOne({ 
      _id: subscription.clientId,
      userId: req.user._id 
    });

    if (!client) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized',
      });
    }

    const isOffline = ['manual', 'bank_transfer'].includes(paymentMethod);

    if (isOffline) {
      // Find the latest open/failed invoice to link
      const invoice = await BillingInvoice.findOne({
        clientId: client._id,
        subscriptionId: subscription._id,
        status: { $in: ['open', 'failed'] }
      }).sort({ createdAt: -1 });

      // Create PaymentAttempt with status 'pending'
      const idempotencyKey = `payment-attempt:${subscription._id}:${transactionId}:${Date.now()}`;
      await PaymentAttempt.create({
        invoiceId: invoice ? invoice._id : subscription._id,
        clientId: client._id,
        subscriptionId: subscription._id,
        provider: paymentMethod,
        status: 'pending',
        amount: Number(amount),
        currency: subscription.billing?.currency || 'INR',
        idempotencyKey,
        externalPaymentId: transactionId,
        externalOrderId: invoiceUrl,
        attemptedAt: new Date()
      });

      // Add to subscription's paymentHistory with status 'pending_approval'
      await subscription.addPayment({
        amount,
        transactionId,
        paymentMethod,
        invoiceUrl,
        status: 'pending_approval',
        description: `Payment for ${subscription.billingCycle} subscription (Pending Verification)`,
      });

      logger.info(`Offline payment submitted for subscription: ${amount} ${subscription.billing.currency} (UTR: ${transactionId})`);

      return res.status(200).json({
        success: true,
        message: 'Offline payment submitted successfully. Awaiting administrator verification.',
        data: subscription,
      });
    }

    await subscription.addPayment({
      amount,
      transactionId,
      paymentMethod,
      invoiceUrl,
      status: 'paid',
      description: `Payment for ${subscription.billingCycle} subscription`,
    });

    logger.info(`Payment added for subscription: ${amount} ${subscription.billing.currency}`);

    res.status(200).json({
      success: true,
      message: 'Payment recorded successfully',
      data: subscription,
    });
  } catch (error) {
    logger.error(`Add payment error: ${error.message}`);
    next(error);
  }
};

// @desc    Get subscription usage
// @route   GET /api/v1/subscriptions/:id/usage
// @access  Private
export const getSubscriptionUsage = async (req, res, next) => {
  try {
    const subscription = await Subscription.findById(req.params.id).populate('planId');

    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: 'Subscription not found',
      });
    }

    // Verify ownership
    const client = await Client.findOne({ 
      _id: subscription.clientId,
      userId: req.user._id 
    });

    if (!client) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized',
      });
    }

    const messagesLimit = await subscription.checkUsageLimit('messages');
    const conversationsLimit = await subscription.checkUsageLimit('conversations');
    const apiCallsLimit = await subscription.checkUsageLimit('apiCalls');

    res.status(200).json({
      success: true,
      data: {
        usage: subscription.usage,
        limits: {
          messages: messagesLimit,
          conversations: conversationsLimit,
          apiCalls: apiCallsLimit,
        },
        plan: subscription.planId,
      },
    });
  } catch (error) {
    logger.error(`Get subscription usage error: ${error.message}`);
    next(error);
  }
};

// @desc    Get all subscriptions (Admin only)
// @route   GET /api/v1/subscriptions
// @access  Private/Admin
export const getAllSubscriptions = async (req, res, next) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    const filter = {};
    if (req.query.status) {
      filter.status = req.query.status;
    }

    const subscriptions = await Subscription.find(filter)
      .populate('planId')
      .populate('clientId', 'name email')
      .populate('userId', 'name email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Subscription.countDocuments(filter);

    res.status(200).json({
      success: true,
      count: subscriptions.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: subscriptions,
    });
  } catch (error) {
    logger.error(`Get all subscriptions error: ${error.message}`);
    next(error);
  }
};

// @desc    Get subscription statistics (Admin only)
// @route   GET /api/v1/subscriptions/stats
// @access  Private/Admin
export const getSubscriptionStats = async (req, res, next) => {
  try {
    const totalSubscriptions = await Subscription.countDocuments();
    const activeSubscriptions = await Subscription.countDocuments({ status: 'active' });
    const trialSubscriptions = await Subscription.countDocuments({ status: 'trial' });
    const cancelledSubscriptions = await Subscription.countDocuments({ status: 'cancelled' });
    const expiredSubscriptions = await Subscription.countDocuments({ status: 'expired' });

    // Revenue calculation (simplified)
    const activeRevenue = await Subscription.aggregate([
      { $match: { status: { $in: ['active', 'trial'] } } },
      { $group: { _id: null, total: { $sum: '$billing.amount' } } },
    ]);

    // Subscriptions by plan
    const byPlan = await Subscription.aggregate([
      { $match: { status: { $in: ['active', 'trial'] } } },
      { $group: { _id: '$planId', count: { $sum: 1 } } },
      { $lookup: { from: 'plans', localField: '_id', foreignField: '_id', as: 'plan' } },
      { $unwind: '$plan' },
      { $project: { planName: '$plan.name', count: 1 } },
    ]);

    res.status(200).json({
      success: true,
      data: {
        total: totalSubscriptions,
        active: activeSubscriptions,
        trial: trialSubscriptions,
        cancelled: cancelledSubscriptions,
        expired: expiredSubscriptions,
        monthlyRevenue: activeRevenue[0]?.total || 0,
        byPlan,
      },
    });
  } catch (error) {
    logger.error(`Get subscription stats error: ${error.message}`);
    next(error);
  }
};

export default {
  getPlans,
  getPlan,
  createRazorpayOrder,
  createPlan,
  updatePlan,
  deletePlan,
  getMySubscription,
  createSubscription,
  changePlan,
  cancelSubscription,
  renewSubscription,
  addPayment,
  getSubscriptionUsage,
  getAllSubscriptions,
  getSubscriptionStats,
};
