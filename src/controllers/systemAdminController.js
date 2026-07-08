import bcrypt from 'bcryptjs';
import Client from '../models/Client.js';
import User from '../models/User.js';
import Plan from '../models/Plan.js';
import Subscription from '../models/Subscription.js';
import Wallet from '../models/Wallet.js';
import Message from '../models/Message.js';
import Settings from '../models/Settings.js';
import AuditLog from '../models/AuditLog.js';
import PaymentProviderConfig from '../models/PaymentProviderConfig.js';
import PaymentMethod from '../models/PaymentMethod.js';
import BillingInvoice from '../models/BillingInvoice.js';
import PaymentAttempt from '../models/PaymentAttempt.js';
import { writeAuditLog } from '../services/auditService.js';
import {
  attemptInvoicePayment,
  createSubscriptionInvoice,
  markInvoicePaid,
  runAutoRenewal,
} from '../services/paymentGatewayService.js';
import { getOrCreateWallet, fromPaise } from '../services/walletService.js';
import logger from '../utils/logger.js';
import { parseQueryParams, sendCSVResponse } from '../utils/adminUtils.js';

const allowedPlanNames = ['Free', 'Starter', 'Growth', 'Pro', 'Business', 'Enterprise'];
const providerDefaults = [
  { provider: 'razorpay', displayName: 'Razorpay' },
  { provider: 'stripe', displayName: 'Stripe' },
  { provider: 'paypal', displayName: 'PayPal' },
  { provider: 'manual', displayName: 'Manual payment' },
  { provider: 'bank_transfer', displayName: 'Bank transfer' },
];

const parsePagination = (req) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 20), 100);
  return { page, limit, skip: (page - 1) * limit };
};

const sendPage = (res, { data, total, page, limit }) =>
  res.status(200).json({
    success: true,
    count: data.length,
    total,
    page,
    pages: Math.ceil(total / limit),
    data,
  });

const sanitizeUser = (user) => {
  if (!user) return null;
  const obj = user.toObject ? user.toObject() : user;
  delete obj.password;
  delete obj.refreshToken;
  delete obj.resetPasswordToken;
  return obj;
};

const syncClientSubscriptionPointers = async (subscription) => {
  const plan = await Plan.findById(subscription.planId);
  const client = await Client.findById(subscription.clientId);
  if (client && plan) {
    client.plan = plan.name;
    client.usageLimit = plan.features?.messagesPerMonth === -1 ? 999999999 : plan.features?.messagesPerMonth || client.usageLimit;
    await client.save();
  }
  await User.findByIdAndUpdate(subscription.userId, {
    subscriptionId: subscription._id,
    planId: subscription.planId,
  });
  return { client, plan };
};

const getPeriodEnd = (start, cycle) => {
  const end = new Date(start);
  if (cycle === 'yearly') end.setFullYear(end.getFullYear() + 1);
  else end.setMonth(end.getMonth() + 1);
  return end;
};

const ensureProviders = async () => {
  for (const provider of providerDefaults) {
    await PaymentProviderConfig.findOneAndUpdate(
      { provider: provider.provider },
      { $setOnInsert: provider },
      { upsert: true, new: true }
    );
  }
};

const mergeSecretMap = (existingMap = new Map(), incoming = {}) => {
  const result = new Map(existingMap);
  Object.entries(incoming || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '' || value === '********') return;
    result.set(key, String(value));
  });
  return result;
};

export const getOverview = async (req, res, next) => {
  try {
    const [
      totalClients,
      activeClients,
      suspendedClients,
      trialAccounts,
      activeSubscriptions,
      paymentFailures,
      walletRows,
      revenueRows,
      recentActivity,
    ] = await Promise.all([
      Client.countDocuments(),
      Client.countDocuments({ status: 'active' }),
      Client.countDocuments({ status: 'suspended' }),
      Subscription.countDocuments({ status: 'trial' }),
      Subscription.countDocuments({ status: 'active' }),
      BillingInvoice.countDocuments({ status: 'failed' }),
      Wallet.aggregate([{ $group: { _id: null, balance: { $sum: '$balancePaise' }, reserved: { $sum: '$reservedPaise' } } }]),
      Subscription.aggregate([
        { $match: { status: { $in: ['active', 'trial'] } } },
        { $group: { _id: '$billingCycle', amount: { $sum: '$billing.amount' } } },
      ]),
      AuditLog.find().sort({ createdAt: -1 }).limit(10),
    ]);

    const monthlyRevenue = revenueRows.reduce(
      (sum, row) => sum + (row._id === 'yearly' ? Number(row.amount || 0) / 12 : Number(row.amount || 0)),
      0
    );

    res.status(200).json({
      success: true,
      data: {
        cards: {
          totalClients,
          activeClients,
          suspendedClients,
          trialAccounts,
          activeSubscriptions,
          paymentFailures,
          walletBalance: fromPaise(walletRows[0]?.balance || 0),
          walletReserved: fromPaise(walletRows[0]?.reserved || 0),
          mrr: Number(monthlyRevenue.toFixed(2)),
          arr: Number((monthlyRevenue * 12).toFixed(2)),
        },
        recentActivity,
      },
    });
  } catch (error) {
    logger.error(`System overview error: ${error.message}`);
    next(error);
  }
};

export const getActivity = async (req, res, next) => {
  try {
    const { query, sort, page, limit, skip } = parseQueryParams(req);
    if (req.query.action) query.action = req.query.action;
    if (req.query.resourceType) query.resourceType = req.query.resourceType;

    if (req.query.search) {
      const searchRegex = { $regex: req.query.search, $options: 'i' };
      query.$or = [
        { actorName: searchRegex },
        { action: searchRegex },
        { resourceType: searchRegex },
        { resourceLabel: searchRegex }
      ];
    }

    if (req.query.export === 'csv') {
      const logs = await AuditLog.find(query).sort(sort);
      const csvData = logs.map((l) => ({
        ID: l._id.toString(),
        Time: l.createdAt ? l.createdAt.toISOString() : '',
        ActorName: l.actorName || 'System',
        ActorId: l.actorId ? l.actorId.toString() : '',
        Action: l.action,
        ResourceType: l.resourceType,
        ResourceId: l.resourceId ? l.resourceId.toString() : '',
        ResourceLabel: l.resourceLabel || '',
        IPAddress: l.ipAddress || '',
      }));
      return sendCSVResponse(res, csvData, 'audit-logs-export');
    }

    const [data, total] = await Promise.all([
      AuditLog.find(query).sort(sort).skip(skip).limit(limit),
      AuditLog.countDocuments(query),
    ]);
    sendPage(res, { data, total, page, limit });
  } catch (error) {
    next(error);
  }
};

export const listClients = async (req, res, next) => {
  try {
    const { query, sort, page, limit, skip } = parseQueryParams(req);
    if (req.query.status) query.status = req.query.status;
    if (req.query.plan) query.plan = req.query.plan;
    if (req.query.search) {
      query.$or = [
        { name: { $regex: req.query.search, $options: 'i' } },
        { email: { $regex: req.query.search, $options: 'i' } },
        { phone: { $regex: req.query.search, $options: 'i' } },
      ];
    }

    if (req.query.export === 'csv') {
      const clients = await Client.find(query).populate('userId', 'name email phoneNumber role status').sort(sort);
      const clientIds = clients.map((c) => c._id);
      const subscriptions = await Subscription.find({ clientId: { $in: clientIds } }).sort({ createdAt: -1 });
      const subMap = new Map(subscriptions.map((s) => [s.clientId.toString(), s]));
      
      const csvData = clients.map((client) => {
        const sub = subMap.get(client._id.toString());
        return {
          ID: client._id.toString(),
          Name: client.name,
          Email: client.email || '',
          Phone: client.phone || '',
          Website: client.website || '',
          Status: client.status,
          Plan: client.plan,
          UsageLimit: client.usageLimit,
          CurrentUsage: client.currentUsage,
          OwnerName: client.userId?.name || '',
          OwnerEmail: client.userId?.email || '',
          SubscriptionStatus: sub?.status || 'none',
          SubscriptionPeriodEnd: sub?.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : '',
          CreatedAt: client.createdAt ? client.createdAt.toISOString() : '',
        };
      });
      return sendCSVResponse(res, csvData, 'clients-export');
    }

    const [clients, total] = await Promise.all([
      Client.find(query).populate('userId', 'name email phoneNumber role status').sort(sort).skip(skip).limit(limit),
      Client.countDocuments(query),
    ]);
    const clientIds = clients.map((client) => client._id);
    const subscriptions = await Subscription.find({
      clientId: { $in: clientIds },
      status: req.query.subscriptionStatus || { $in: ['active', 'trial', 'past_due', 'suspended'] },
    }).populate('planId').sort({ createdAt: -1 });
    const subMap = new Map(subscriptions.map((sub) => [sub.clientId.toString(), sub]));

    sendPage(res, {
      data: clients.map((client) => ({ ...client.toObject(), subscription: subMap.get(client._id.toString()) || null })),
      total,
      page,
      limit,
    });
  } catch (error) {
    next(error);
  }
};

export const createClient = async (req, res, next) => {
  try {
    const { owner, client: clientInput = {}, planId, billingCycle = 'monthly', trialDays = 0 } = req.body;
    let user = owner?.userId ? await User.findById(owner.userId) : null;

    if (!user) {
      const password = owner?.password || `ConversAI@${Math.random().toString(36).slice(2, 8)}`;
      user = await User.create({
        name: owner?.name || clientInput.name,
        email: owner?.email || clientInput.email,
        phoneNumber: owner?.phoneNumber || clientInput.phone,
        password,
        role: owner?.role || 'admin',
        status: 'active',
        phoneVerified: true,
      });
    }

    const plan = planId ? await Plan.findById(planId) : await Plan.findOne({ name: clientInput.plan || 'Free' });
    const client = await Client.create({
      name: clientInput.name,
      email: clientInput.email || user.email,
      phone: clientInput.phone || user.phoneNumber,
      website: clientInput.website,
      status: clientInput.status || 'active',
      plan: plan?.name || 'Free',
      usageLimit: plan?.features?.messagesPerMonth === -1 ? 999999999 : plan?.features?.messagesPerMonth || 1000,
      userId: user._id,
      billingInfo: clientInput.billingInfo,
      settings: clientInput.settings,
    });
    await getOrCreateWallet(client._id);

    let subscription = null;
    if (plan) {
      const now = new Date();
      const currentPeriodEnd = getPeriodEnd(now, billingCycle);
      const trialEnd = trialDays > 0 ? new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000) : null;
      subscription = await Subscription.create({
        clientId: client._id,
        userId: user._id,
        planId: plan._id,
        status: trialEnd ? 'trial' : 'active',
        billingCycle,
        currentPeriodStart: now,
        currentPeriodEnd,
        trialStart: trialEnd ? now : null,
        trialEnd,
        billing: {
          amount: Number(plan.price?.[billingCycle] || 0),
          currency: plan.price?.currency || 'INR',
          nextBillingDate: trialEnd || currentPeriodEnd,
          paymentMethod: 'manual',
          paymentStatus: trialEnd ? 'pending' : 'paid',
        },
      });
      user.subscriptionId = subscription._id;
      user.planId = plan._id;
      await user.save();
    }

    await writeAuditLog({ req, action: 'created', resourceType: 'client', resourceId: client._id, resourceLabel: client.name, after: client.toObject() });
    res.status(201).json({ success: true, message: 'Client created', data: { client, owner: sanitizeUser(user), subscription } });
  } catch (error) {
    next(error);
  }
};

export const getClientDetail = async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.id).populate('userId', 'name email phoneNumber role status');
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });

    const [subscription, wallet, teamCount, messageCount, paymentMethods, invoices] = await Promise.all([
      Subscription.findOne({ clientId: client._id }).populate('planId').sort({ createdAt: -1 }),
      Wallet.findOne({ clientId: client._id }),
      User.countDocuments({ _id: { $in: client.teamMembers || [] } }),
      Message.countDocuments({ clientId: client._id }),
      PaymentMethod.find({ clientId: client._id }).sort({ isDefault: -1, createdAt: -1 }),
      BillingInvoice.find({ clientId: client._id }).sort({ createdAt: -1 }).limit(10),
    ]);

    res.status(200).json({
      success: true,
      data: {
        client,
        owner: client.userId,
        subscription,
        wallet: wallet
          ? { balance: fromPaise(wallet.balancePaise), reserved: fromPaise(wallet.reservedPaise), currency: wallet.currency }
          : null,
        stats: { teamCount, messageCount, whatsappConnected: client.isWhatsAppConnected() },
        paymentMethods,
        invoices,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const updateClient = async (req, res, next) => {
  try {
    const before = await Client.findById(req.params.id);
    if (!before) return res.status(404).json({ success: false, message: 'Client not found' });

    const allowed = ['name', 'email', 'phone', 'website', 'status', 'billingInfo', 'settings'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)));
    const client = await Client.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true });
    await writeAuditLog({ req, action: 'updated', resourceType: 'client', resourceId: client._id, resourceLabel: client.name, before: before.toObject(), after: client.toObject() });
    res.status(200).json({ success: true, message: 'Client updated', data: client });
  } catch (error) {
    next(error);
  }
};

export const setClientStatus = async (req, res, next) => {
  try {
    const status = req.params.action === 'activate' ? 'active' : 'suspended';
    const client = await Client.findByIdAndUpdate(req.params.id, { status }, { new: true });
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });
    await writeAuditLog({ req, action: status, resourceType: 'client', resourceId: client._id, resourceLabel: client.name });
    res.status(200).json({ success: true, message: `Client ${status}`, data: client });
  } catch (error) {
    next(error);
  }
};

export const archiveClient = async (req, res, next) => {
  try {
    const client = await Client.findByIdAndUpdate(req.params.id, { status: 'suspended' }, { new: true });
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });
    await writeAuditLog({ req, action: 'archived', resourceType: 'client', resourceId: client._id, resourceLabel: client.name });
    res.status(200).json({ success: true, message: 'Client archived', data: client });
  } catch (error) {
    next(error);
  }
};

export const listUsers = async (req, res, next) => {
  try {
    const { query, sort, page, limit, skip } = parseQueryParams(req);
    if (req.query.role) query.role = req.query.role;
    if (req.query.status) query.status = req.query.status;
    if (req.query.search) {
      query.$or = [
        { name: { $regex: req.query.search, $options: 'i' } },
        { email: { $regex: req.query.search, $options: 'i' } },
        { phoneNumber: { $regex: req.query.search, $options: 'i' } },
      ];
    }

    if (req.query.export === 'csv') {
      const users = await User.find(query).select('-password -refreshToken').sort(sort);
      const csvData = users.map((u) => ({
        ID: u._id.toString(),
        Name: u.name,
        Email: u.email,
        Phone: u.phoneNumber || '',
        Role: u.role,
        Status: u.status,
        PhoneVerified: u.phoneVerified ? 'Yes' : 'No',
        CreatedAt: u.createdAt ? u.createdAt.toISOString() : '',
      }));
      return sendCSVResponse(res, csvData, 'users-export');
    }

    const [users, total] = await Promise.all([
      User.find(query).select('-password -refreshToken').sort(sort).skip(skip).limit(limit),
      User.countDocuments(query),
    ]);
    sendPage(res, { data: users, total, page, limit });
  } catch (error) {
    next(error);
  }
};

export const createUser = async (req, res, next) => {
  try {
    const user = await User.create({
      name: req.body.name,
      email: req.body.email,
      phoneNumber: req.body.phoneNumber,
      password: req.body.password || `ConversAI@${Math.random().toString(36).slice(2, 8)}`,
      role: req.body.role || 'admin',
      status: req.body.status || 'active',
      phoneVerified: Boolean(req.body.phoneVerified ?? true),
    });
    await writeAuditLog({ req, action: 'created', resourceType: 'user', resourceId: user._id, resourceLabel: user.name });
    res.status(201).json({ success: true, message: 'User created', data: sanitizeUser(user) });
  } catch (error) {
    next(error);
  }
};

export const updateUser = async (req, res, next) => {
  try {
    const allowed = ['name', 'email', 'phoneNumber', 'role', 'status', 'phoneVerified'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)));
    if (req.body.password) updates.password = await bcrypt.hash(req.body.password, 10);
    const user = await User.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true }).select('-password -refreshToken');
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    await writeAuditLog({ req, action: 'updated', resourceType: 'user', resourceId: user._id, resourceLabel: user.name });
    res.status(200).json({ success: true, message: 'User updated', data: user });
  } catch (error) {
    next(error);
  }
};

export const suspendUser = async (req, res, next) => {
  try {
    const user = await User.findByIdAndUpdate(req.params.id, { status: 'suspended' }, { new: true }).select('-password -refreshToken');
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    await writeAuditLog({ req, action: 'suspended', resourceType: 'user', resourceId: user._id, resourceLabel: user.name });
    res.status(200).json({ success: true, message: 'User suspended', data: user });
  } catch (error) {
    next(error);
  }
};

export const listPlans = async (req, res, next) => {
  try {
    const plans = await Plan.find(req.query.includeInactive === 'true' ? {} : { isActive: true }).sort({ order: 1 });
    res.status(200).json({ success: true, count: plans.length, data: plans });
  } catch (error) {
    next(error);
  }
};

const normalizePlanPayload = (body) => ({
  name: allowedPlanNames.includes(body.name) ? body.name : undefined,
  displayName: body.displayName,
  description: body.description,
  price: body.price,
  features: {
    ...body.features,
    whatsappNumbers: Number(body.features?.whatsappNumbers ?? 1),
    businesses: Number(body.features?.businesses ?? 1),
  },
  limits: body.limits,
  isActive: body.isActive,
  isPopular: body.isPopular,
  trialDays: body.trialDays,
  order: body.order,
  metadata: body.metadata,
});

export const createPlan = async (req, res, next) => {
  try {
    const plan = await Plan.create(normalizePlanPayload(req.body));
    await writeAuditLog({ req, action: 'created', resourceType: 'plan', resourceId: plan._id, resourceLabel: plan.name });
    res.status(201).json({ success: true, message: 'Plan created', data: plan });
  } catch (error) {
    next(error);
  }
};

export const updatePlan = async (req, res, next) => {
  try {
    const before = await Plan.findById(req.params.id);
    if (!before) return res.status(404).json({ success: false, message: 'Plan not found' });
    const plan = await Plan.findByIdAndUpdate(req.params.id, normalizePlanPayload(req.body), { new: true, runValidators: true });
    await writeAuditLog({ req, action: 'updated', resourceType: 'plan', resourceId: plan._id, resourceLabel: plan.name, before: before.toObject(), after: plan.toObject() });
    res.status(200).json({ success: true, message: 'Plan updated', data: plan });
  } catch (error) {
    next(error);
  }
};

export const deletePlan = async (req, res, next) => {
  try {
    const active = await Subscription.countDocuments({ planId: req.params.id, status: { $in: ['active', 'trial', 'past_due'] } });
    if (active > 0) {
      return res.status(400).json({ success: false, message: `Cannot delete plan with ${active} active subscription(s)` });
    }
    const plan = await Plan.findByIdAndUpdate(req.params.id, { isActive: false }, { new: true });
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });
    await writeAuditLog({ req, action: 'archived', resourceType: 'plan', resourceId: plan._id, resourceLabel: plan.name });
    res.status(200).json({ success: true, message: 'Plan archived', data: plan });
  } catch (error) {
    next(error);
  }
};

export const listSubscriptions = async (req, res, next) => {
  try {
    const { query, sort, page, limit, skip } = parseQueryParams(req);
    if (req.query.status) query.status = req.query.status;
    if (req.query.clientId) query.clientId = req.query.clientId;
    if (req.query.planId) query.planId = req.query.planId;
    
    // Search clients or users by search query
    if (req.query.search) {
      const searchRegex = { $regex: req.query.search, $options: 'i' };
      const [matchingClients, matchingUsers] = await Promise.all([
        Client.find({ name: searchRegex }).select('_id'),
        User.find({ $or: [{ name: searchRegex }, { email: searchRegex }] }).select('_id')
      ]);
      const clientIds = matchingClients.map(c => c._id);
      const userIds = matchingUsers.map(u => u._id);
      query.$or = [
        { clientId: { $in: clientIds } },
        { userId: { $in: userIds } }
      ];
    }

    if (req.query.export === 'csv') {
      const subs = await Subscription.find(query)
        .populate('clientId', 'name email phone')
        .populate('userId', 'name email phoneNumber')
        .populate('planId')
        .sort(sort);

      const csvData = subs.map((s) => ({
        ID: s._id.toString(),
        ClientName: s.clientId?.name || '',
        ClientEmail: s.clientId?.email || '',
        PlanName: s.planId?.displayName || s.planId?.name || '',
        Status: s.status,
        BillingCycle: s.billingCycle,
        PeriodStart: s.currentPeriodStart ? s.currentPeriodStart.toISOString() : '',
        PeriodEnd: s.currentPeriodEnd ? s.currentPeriodEnd.toISOString() : '',
        TrialEnd: s.trialEnd ? s.trialEnd.toISOString() : '',
        Amount: s.billing?.amount || 0,
        Currency: s.billing?.currency || 'INR',
        PaymentStatus: s.billing?.paymentStatus || '',
        CreatedAt: s.createdAt ? s.createdAt.toISOString() : '',
      }));
      return sendCSVResponse(res, csvData, 'subscriptions-export');
    }

    const [data, total] = await Promise.all([
      Subscription.find(query)
        .populate('clientId', 'name email phone status')
        .populate('userId', 'name email phoneNumber')
        .populate('planId')
        .sort(sort)
        .skip(skip)
        .limit(limit),
      Subscription.countDocuments(query),
    ]);
    sendPage(res, { data, total, page, limit });
  } catch (error) {
    next(error);
  }
};

export const getSubscription = async (req, res, next) => {
  try {
    const subscription = await Subscription.findById(req.params.id).populate('clientId').populate('userId', '-password -refreshToken').populate('planId');
    if (!subscription) return res.status(404).json({ success: false, message: 'Subscription not found' });
    const invoices = await BillingInvoice.find({ subscriptionId: subscription._id }).sort({ createdAt: -1 }).limit(20);
    res.status(200).json({ success: true, data: { subscription, invoices } });
  } catch (error) {
    next(error);
  }
};

export const createSubscription = async (req, res, next) => {
  try {
    const client = await Client.findById(req.body.clientId);
    const plan = await Plan.findById(req.body.planId);
    if (!client || !plan) return res.status(404).json({ success: false, message: 'Client or plan not found' });

    const start = req.body.currentPeriodStart ? new Date(req.body.currentPeriodStart) : new Date();
    const billingCycle = req.body.billingCycle || 'monthly';
    const end = req.body.currentPeriodEnd ? new Date(req.body.currentPeriodEnd) : getPeriodEnd(start, billingCycle);
    const trialEnd = req.body.trialEnd ? new Date(req.body.trialEnd) : null;
    const subscription = await Subscription.create({
      clientId: client._id,
      userId: client.userId,
      planId: plan._id,
      status: req.body.status || (trialEnd ? 'trial' : 'active'),
      billingCycle,
      currentPeriodStart: start,
      currentPeriodEnd: end,
      trialStart: req.body.trialStart ? new Date(req.body.trialStart) : trialEnd ? start : null,
      trialEnd,
      billing: {
        amount: Number(req.body.billing?.amount ?? plan.price?.[billingCycle] ?? 0),
        currency: req.body.billing?.currency || plan.price?.currency || 'INR',
        nextBillingDate: req.body.billing?.nextBillingDate ? new Date(req.body.billing.nextBillingDate) : trialEnd || end,
        paymentMethod: req.body.billing?.paymentMethod || 'manual',
        paymentStatus: req.body.billing?.paymentStatus || 'pending',
      },
      notes: req.body.notes || '',
    });
    await syncClientSubscriptionPointers(subscription);
    await writeAuditLog({ req, action: 'created', resourceType: 'subscription', resourceId: subscription._id, resourceLabel: client.name });
    res.status(201).json({ success: true, message: 'Subscription created', data: subscription });
  } catch (error) {
    next(error);
  }
};

export const updateSubscription = async (req, res, next) => {
  try {
    const before = await Subscription.findById(req.params.id);
    if (!before) return res.status(404).json({ success: false, message: 'Subscription not found' });
    const allowed = ['status', 'billingCycle', 'currentPeriodStart', 'currentPeriodEnd', 'trialStart', 'trialEnd', 'cancelAtPeriodEnd', 'billing', 'notes'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)));
    const subscription = await Subscription.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true });
    await writeAuditLog({ req, action: 'updated', resourceType: 'subscription', resourceId: subscription._id, before: before.toObject(), after: subscription.toObject() });
    res.status(200).json({ success: true, message: 'Subscription updated', data: subscription });
  } catch (error) {
    next(error);
  }
};

export const changeSubscriptionPlan = async (req, res, next) => {
  try {
    const subscription = await Subscription.findById(req.params.id);
    const plan = await Plan.findById(req.body.newPlanId);
    if (!subscription || !plan) return res.status(404).json({ success: false, message: 'Subscription or plan not found' });
    const oldPlanId = subscription.planId;
    subscription.planId = plan._id;
    subscription.billing.amount = Number(plan.price?.[subscription.billingCycle] || 0);
    subscription.billing.currency = plan.price?.currency || subscription.billing.currency;
    await subscription.save();
    await syncClientSubscriptionPointers(subscription);
    await writeAuditLog({ req, action: 'changed_plan', resourceType: 'subscription', resourceId: subscription._id, before: { planId: oldPlanId }, after: { planId: plan._id } });
    res.status(200).json({ success: true, message: 'Plan changed', data: subscription });
  } catch (error) {
    next(error);
  }
};

export const updateTrial = async (req, res, next) => {
  try {
    const subscription = await Subscription.findById(req.params.id);
    if (!subscription) return res.status(404).json({ success: false, message: 'Subscription not found' });
    const action = req.body.action || 'extend';
    const now = new Date();
    if (action === 'start') {
      subscription.status = 'trial';
      subscription.trialStart = now;
      subscription.trialEnd = req.body.trialEnd ? new Date(req.body.trialEnd) : new Date(now.getTime() + Number(req.body.days || 7) * 86400000);
      subscription.billing.nextBillingDate = subscription.trialEnd;
    } else if (action === 'end') {
      subscription.status = 'active';
      subscription.trialEnd = now;
      subscription.billing.nextBillingDate = subscription.currentPeriodEnd;
    } else if (action === 'convert') {
      subscription.status = 'active';
      subscription.billing.paymentStatus = 'paid';
      subscription.billing.nextBillingDate = subscription.currentPeriodEnd;
    } else {
      subscription.status = 'trial';
      subscription.trialEnd = req.body.trialEnd ? new Date(req.body.trialEnd) : new Date((subscription.trialEnd || now).getTime() + Number(req.body.days || 7) * 86400000);
      subscription.billing.nextBillingDate = subscription.trialEnd;
    }
    await subscription.save();
    await writeAuditLog({ req, action: `trial_${action}`, resourceType: 'subscription', resourceId: subscription._id });
    res.status(200).json({ success: true, message: 'Trial updated', data: subscription });
  } catch (error) {
    next(error);
  }
};

export const cancelSubscription = async (req, res, next) => {
  try {
    const subscription = await Subscription.findById(req.params.id);
    if (!subscription) return res.status(404).json({ success: false, message: 'Subscription not found' });
    await subscription.cancel(Boolean(req.body.immediately));
    await writeAuditLog({ req, action: 'cancelled', resourceType: 'subscription', resourceId: subscription._id });
    res.status(200).json({ success: true, message: 'Subscription cancelled', data: subscription });
  } catch (error) {
    next(error);
  }
};

export const renewSubscription = async (req, res, next) => {
  try {
    const subscription = await Subscription.findById(req.params.id);
    if (!subscription) return res.status(404).json({ success: false, message: 'Subscription not found' });
    await subscription.renew();
    await writeAuditLog({ req, action: 'renewed', resourceType: 'subscription', resourceId: subscription._id });
    res.status(200).json({ success: true, message: 'Subscription renewed', data: subscription });
  } catch (error) {
    next(error);
  }
};

export const addSubscriptionPayment = async (req, res, next) => {
  try {
    const subscription = await Subscription.findById(req.params.id);
    if (!subscription) return res.status(404).json({ success: false, message: 'Subscription not found' });
    await subscription.addPayment({
      amount: Number(req.body.amount || subscription.billing.amount || 0),
      currency: req.body.currency || subscription.billing.currency,
      paymentMethod: req.body.paymentMethod || 'manual',
      transactionId: req.body.transactionId || `manual_${Date.now()}`,
      invoiceUrl: req.body.invoiceUrl,
      status: req.body.status || 'paid',
      description: req.body.description || 'System-admin recorded payment',
    });
    await writeAuditLog({ req, action: 'payment_added', resourceType: 'subscription', resourceId: subscription._id });
    res.status(200).json({ success: true, message: 'Payment added', data: subscription });
  } catch (error) {
    next(error);
  }
};

export const listPaymentProviders = async (req, res, next) => {
  try {
    await ensureProviders();
    const providers = await PaymentProviderConfig.find().sort({ provider: 1 });
    res.status(200).json({ success: true, data: providers.map((provider) => provider.safeObject()) });
  } catch (error) {
    next(error);
  }
};

export const updatePaymentProvider = async (req, res, next) => {
  try {
    let provider = await PaymentProviderConfig.findOne({ provider: req.params.provider });
    if (!provider) {
      provider = new PaymentProviderConfig({
        provider: req.params.provider,
        displayName: req.body.displayName || req.params.provider,
      });
    }

    provider.displayName = req.body.displayName || provider.displayName;
    provider.enabled = Boolean(req.body.enabled);
    provider.mode = req.body.mode || 'test';
    provider.credentials = mergeSecretMap(provider.credentials, req.body.credentials);
    provider.settings = req.body.settings || {};
    if (req.body.webhookSecret && req.body.webhookSecret !== '********') {
      provider.webhookSecret = req.body.webhookSecret;
    }
    provider.isConfigured = Boolean(req.body.isConfigured ?? req.body.enabled);
    await provider.save();

    await writeAuditLog({ req, action: 'updated', resourceType: 'payment_provider', resourceId: provider._id, resourceLabel: provider.provider });
    res.status(200).json({ success: true, message: 'Payment provider updated', data: provider.safeObject() });
  } catch (error) {
    next(error);
  }
};

export const listPaymentMethods = async (req, res, next) => {
  try {
    const data = await PaymentMethod.find({ clientId: req.params.id }).sort({ isDefault: -1, createdAt: -1 });
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

export const listAllPaymentMethods = async (req, res, next) => {
  try {
    const { query, sort, page, limit, skip } = parseQueryParams(req);
    if (req.query.provider) query.provider = req.query.provider;
    if (req.query.status) query.status = req.query.status;
    if (req.query.clientId) query.clientId = req.query.clientId;

    if (req.query.search) {
      const searchRegex = { $regex: req.query.search, $options: 'i' };
      const matchingClients = await Client.find({ name: searchRegex }).select('_id');
      const clientIds = matchingClients.map(c => c._id);
      query.$or = [
        { label: searchRegex },
        { provider: searchRegex },
        { clientId: { $in: clientIds } }
      ];
    }

    if (req.query.export === 'csv') {
      const methods = await PaymentMethod.find(query)
        .populate('clientId', 'name email phone status plan')
        .sort(sort);

      const csvData = methods.map((m) => ({
        ID: m._id.toString(),
        ClientName: m.clientId?.name || '',
        Provider: m.provider,
        MethodType: m.type,
        Label: m.label,
        ExternalCustomerId: m.externalCustomerId || '',
        ExternalMethodId: m.externalMethodId || '',
        IsDefault: m.isDefault ? 'Yes' : 'No',
        Status: m.status,
        CreatedAt: m.createdAt ? m.createdAt.toISOString() : '',
      }));
      return sendCSVResponse(res, csvData, 'payment-methods-export');
    }

    const [data, total] = await Promise.all([
      PaymentMethod.find(query)
        .populate('clientId', 'name email phone status plan')
        .sort(sort)
        .skip(skip)
        .limit(limit),
      PaymentMethod.countDocuments(query),
    ]);

    sendPage(res, { data, total, page, limit });
  } catch (error) {
    next(error);
  }
};

export const createPaymentMethod = async (req, res, next) => {
  try {
    if (req.body.isDefault) await PaymentMethod.updateMany({ clientId: req.params.id }, { isDefault: false });
    const paymentMethod = await PaymentMethod.create({ ...req.body, clientId: req.params.id });
    await writeAuditLog({ req, action: 'created', resourceType: 'payment_method', resourceId: paymentMethod._id, resourceLabel: paymentMethod.label });
    res.status(201).json({ success: true, message: 'Payment method created', data: paymentMethod });
  } catch (error) {
    next(error);
  }
};

export const updatePaymentMethod = async (req, res, next) => {
  try {
    const existing = await PaymentMethod.findById(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: 'Payment method not found' });
    if (req.body.isDefault) await PaymentMethod.updateMany({ clientId: existing.clientId }, { isDefault: false });
    const paymentMethod = await PaymentMethod.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    await writeAuditLog({ req, action: 'updated', resourceType: 'payment_method', resourceId: paymentMethod._id, resourceLabel: paymentMethod.label });
    res.status(200).json({ success: true, message: 'Payment method updated', data: paymentMethod });
  } catch (error) {
    next(error);
  }
};

export const deletePaymentMethod = async (req, res, next) => {
  try {
    const paymentMethod = await PaymentMethod.findByIdAndUpdate(req.params.id, { status: 'disabled', isDefault: false }, { new: true });
    if (!paymentMethod) return res.status(404).json({ success: false, message: 'Payment method not found' });
    await writeAuditLog({ req, action: 'disabled', resourceType: 'payment_method', resourceId: paymentMethod._id, resourceLabel: paymentMethod.label });
    res.status(200).json({ success: true, message: 'Payment method disabled', data: paymentMethod });
  } catch (error) {
    next(error);
  }
};

export const listInvoices = async (req, res, next) => {
  try {
    const { query, sort, page, limit, skip } = parseQueryParams(req);
    if (req.query.status) query.status = req.query.status;
    if (req.query.clientId) query.clientId = req.query.clientId;
    
    if (req.query.search) {
      const searchRegex = { $regex: req.query.search, $options: 'i' };
      const matchingClients = await Client.find({ name: searchRegex }).select('_id');
      const clientIds = matchingClients.map(c => c._id);
      query.$or = [
        { invoiceNumber: searchRegex },
        { clientId: { $in: clientIds } }
      ];
    }

    if (req.query.export === 'csv') {
      const invoices = await BillingInvoice.find(query)
        .populate('clientId', 'name email')
        .populate('subscriptionId')
        .sort(sort);

      const csvData = invoices.map((inv) => ({
        ID: inv._id.toString(),
        InvoiceNumber: inv.invoiceNumber,
        ClientName: inv.clientId?.name || '',
        ClientEmail: inv.clientId?.email || '',
        Status: inv.status,
        TotalAmount: inv.totalAmount,
        Currency: inv.currency,
        DueDate: inv.dueDate ? inv.dueDate.toISOString() : '',
        CreatedAt: inv.createdAt ? inv.createdAt.toISOString() : '',
      }));
      return sendCSVResponse(res, csvData, 'invoices-export');
    }

    const [data, total] = await Promise.all([
      BillingInvoice.find(query)
        .populate('clientId', 'name email')
        .populate('subscriptionId')
        .sort(sort)
        .skip(skip)
        .limit(limit),
      BillingInvoice.countDocuments(query),
    ]);
    sendPage(res, { data, total, page, limit });
  } catch (error) {
    next(error);
  }
};

export const retryInvoice = async (req, res, next) => {
  try {
    const invoice = await BillingInvoice.findById(req.params.id);
    if (!invoice) return res.status(404).json({ success: false, message: 'Invoice not found' });
    const method = await PaymentMethod.findOne({ clientId: invoice.clientId, isDefault: true, status: 'active' });
    const attempt = await attemptInvoicePayment({ invoice, paymentMethod: method });
    await writeAuditLog({ req, action: 'retried', resourceType: 'invoice', resourceId: invoice._id, resourceLabel: invoice.invoiceNumber });
    res.status(200).json({ success: true, message: 'Invoice retry queued', data: attempt });
  } catch (error) {
    next(error);
  }
};

export const markInvoicePaidController = async (req, res, next) => {
  try {
    const invoice = await BillingInvoice.findById(req.params.id);
    if (!invoice) return res.status(404).json({ success: false, message: 'Invoice not found' });
    const attempt = await PaymentAttempt.create({
      invoiceId: invoice._id,
      clientId: invoice.clientId,
      subscriptionId: invoice.subscriptionId,
      provider: req.body.provider || 'manual',
      status: 'succeeded',
      amount: invoice.totalAmount,
      currency: invoice.currency,
      idempotencyKey: `manual-paid:${invoice._id}:${Date.now()}`,
      externalPaymentId: req.body.transactionId,
      gatewayResponse: { note: req.body.note },
    });
    await markInvoicePaid({ invoice, attempt });
    await writeAuditLog({ req, action: 'marked_paid', resourceType: 'invoice', resourceId: invoice._id, resourceLabel: invoice.invoiceNumber });
    res.status(200).json({ success: true, message: 'Invoice marked paid', data: invoice });
  } catch (error) {
    next(error);
  }
};

export const refundInvoice = async (req, res, next) => {
  try {
    const invoice = await BillingInvoice.findByIdAndUpdate(req.params.id, { status: 'refunded', metadata: { refundReason: req.body.reason } }, { new: true });
    if (!invoice) return res.status(404).json({ success: false, message: 'Invoice not found' });
    await writeAuditLog({ req, action: 'refunded', resourceType: 'invoice', resourceId: invoice._id, resourceLabel: invoice.invoiceNumber, metadata: { reason: req.body.reason } });
    res.status(200).json({ success: true, message: 'Invoice refunded', data: invoice });
  } catch (error) {
    next(error);
  }
};

export const getConfigs = async (req, res, next) => {
  try {
    const query = req.query.category ? { category: req.query.category } : {};
    const configs = await Settings.find(query).sort({ category: 1, key: 1 });
    res.status(200).json({ success: true, data: configs });
  } catch (error) {
    next(error);
  }
};

export const updateConfig = async (req, res, next) => {
  try {
    const config = await Settings.findById(req.params.id);
    if (!config) return res.status(404).json({ success: false, message: 'Config not found' });
    ['value', 'description', 'dataType', 'isEditable', 'isRequired', 'defaultValue', 'validationRules'].forEach((key) => {
      if (req.body[key] !== undefined) config[key] = req.body[key];
    });
    if (req.body.isSensitive !== undefined) config.isSensitive = req.body.isSensitive;
    if (req.body.value !== undefined) config.isEncrypted = false;
    await config.save();
    await writeAuditLog({ req, action: 'updated', resourceType: 'config', resourceId: config._id, resourceLabel: `${config.category}.${config.key}` });
    res.status(200).json({ success: true, message: 'Config updated', data: config });
  } catch (error) {
    next(error);
  }
};

export const getAuditLogs = getActivity;

export const runRenewals = async (req, res, next) => {
  try {
    const results = await runAutoRenewal();
    await writeAuditLog({ req, action: 'run_auto_renewal', resourceType: 'billing_job', metadata: { count: results.length } });
    res.status(200).json({ success: true, message: 'Auto-renewal job completed', data: results });
  } catch (error) {
    next(error);
  }
};

export const handlePaymentWebhook = async (req, res, next) => {
  try {
    await writeAuditLog({
      req,
      action: 'payment_webhook',
      resourceType: 'payment_webhook',
      resourceLabel: req.params.provider,
      metadata: { provider: req.params.provider, event: req.body?.event },
    });
    res.status(200).json({ success: true, received: true });
  } catch (error) {
    next(error);
  }
};

export const clientsBulkAction = async (req, res, next) => {
  try {
    const { ids, action, metadata = {} } = req.body;
    if (!ids || !ids.length) {
      return res.status(400).json({ success: false, message: 'No client IDs provided' });
    }

    let result = {};
    if (action === 'suspend') {
      result = await Client.updateMany({ _id: { $in: ids } }, { status: 'suspended' });
      await writeAuditLog({ req, action: 'bulk_suspend', resourceType: 'client', metadata: { count: ids.length, ids } });
    } else if (action === 'activate') {
      result = await Client.updateMany({ _id: { $in: ids } }, { status: 'active' });
      await writeAuditLog({ req, action: 'bulk_activate', resourceType: 'client', metadata: { count: ids.length, ids } });
    } else {
      return res.status(400).json({ success: false, message: `Unsupported bulk action: ${action}` });
    }

    res.status(200).json({ success: true, message: `Bulk action ${action} completed successfully`, data: result });
  } catch (error) {
    next(error);
  }
};

export const usersBulkAction = async (req, res, next) => {
  try {
    const { ids, action, metadata = {} } = req.body;
    if (!ids || !ids.length) {
      return res.status(400).json({ success: false, message: 'No user IDs provided' });
    }

    let result = {};
    if (action === 'suspend') {
      result = await User.updateMany({ _id: { $in: ids } }, { status: 'suspended' });
      await writeAuditLog({ req, action: 'bulk_suspend', resourceType: 'user', metadata: { count: ids.length, ids } });
    } else {
      return res.status(400).json({ success: false, message: `Unsupported bulk action: ${action}` });
    }

    res.status(200).json({ success: true, message: `Bulk action ${action} completed successfully`, data: result });
  } catch (error) {
    next(error);
  }
};

export const invoicesBulkAction = async (req, res, next) => {
  try {
    const { ids, action, metadata = {} } = req.body;
    if (!ids || !ids.length) {
      return res.status(400).json({ success: false, message: 'No invoice IDs provided' });
    }

    const results = { succeeded: [], failed: [] };
    if (action === 'retry') {
      for (const id of ids) {
        try {
          const invoice = await BillingInvoice.findById(id);
          if (!invoice) throw new Error('Invoice not found');
          const method = await PaymentMethod.findOne({ clientId: invoice.clientId, isDefault: true, status: 'active' });
          await attemptInvoicePayment({ invoice, paymentMethod: method });
          results.succeeded.push(id);
        } catch (err) {
          results.failed.push({ id, error: err.message });
        }
      }
      await writeAuditLog({ req, action: 'bulk_retry', resourceType: 'invoice', metadata: { count: ids.length, results } });
    } else if (action === 'mark_paid') {
      for (const id of ids) {
        try {
          const invoice = await BillingInvoice.findById(id);
          if (!invoice) throw new Error('Invoice not found');
          if (invoice.status === 'paid') continue;
          
          const attempt = await PaymentAttempt.create({
            invoiceId: invoice._id,
            clientId: invoice.clientId,
            subscriptionId: invoice.subscriptionId,
            provider: metadata.provider || 'manual',
            status: 'succeeded',
            amount: invoice.totalAmount,
            currency: invoice.currency,
            idempotencyKey: `manual-paid:${invoice._id}:${Date.now()}`,
            externalPaymentId: metadata.transactionId,
            gatewayResponse: { note: metadata.note || 'Bulk marked paid' },
          });
          await markInvoicePaid({ invoice, attempt });
          results.succeeded.push(id);
        } catch (err) {
          results.failed.push({ id, error: err.message });
        }
      }
      await writeAuditLog({ req, action: 'bulk_mark_paid', resourceType: 'invoice', metadata: { count: ids.length, results } });
    } else {
      return res.status(400).json({ success: false, message: `Unsupported bulk action: ${action}` });
    }

    res.status(200).json({ success: true, message: `Bulk action ${action} completed`, data: results });
  } catch (error) {
    next(error);
  }
};

export const paymentMethodsBulkAction = async (req, res, next) => {
  try {
    const { ids, action, metadata = {} } = req.body;
    if (!ids || !ids.length) {
      return res.status(400).json({ success: false, message: 'No payment method IDs provided' });
    }

    let result = {};
    if (action === 'delete' || action === 'disable') {
      result = await PaymentMethod.updateMany({ _id: { $in: ids } }, { status: 'disabled', isDefault: false });
      await writeAuditLog({ req, action: `bulk_${action}`, resourceType: 'payment_method', metadata: { count: ids.length, ids } });
    } else if (action === 'enable') {
      result = await PaymentMethod.updateMany({ _id: { $in: ids } }, { status: 'active' });
      await writeAuditLog({ req, action: 'bulk_enable', resourceType: 'payment_method', metadata: { count: ids.length, ids } });
    } else {
      return res.status(400).json({ success: false, message: `Unsupported bulk action: ${action}` });
    }

    res.status(200).json({ success: true, message: `Bulk action ${action} completed successfully`, data: result });
  } catch (error) {
    next(error);
  }
};

export const listPendingSubscriptionPayments = async (req, res, next) => {
  try {
    const attempts = await PaymentAttempt.find({
      status: 'pending',
      provider: { $in: ['manual', 'bank_transfer'] }
    })
      .populate('clientId', 'name phone email')
      .populate('subscriptionId')
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      data: attempts
    });
  } catch (error) {
    next(error);
  }
};

export const approveSubscriptionPayment = async (req, res, next) => {
  try {
    const attempt = await PaymentAttempt.findById(req.params.id);
    if (!attempt) {
      return res.status(404).json({ success: false, message: 'Payment attempt not found' });
    }
    if (attempt.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Payment attempt is not pending' });
    }

    attempt.status = 'succeeded';
    attempt.settledAt = new Date();
    await attempt.save();

    const subscription = await Subscription.findById(attempt.subscriptionId);
    if (subscription) {
      const paymentEntry = subscription.paymentHistory.find(
        (p) => p.transactionId === attempt.externalPaymentId
      );
      if (paymentEntry) {
        paymentEntry.status = 'paid';
        paymentEntry.paidAt = new Date();
      }
      subscription.billing.paymentStatus = 'paid';
      await subscription.renew();
      await subscription.save();
    }

    const invoice = await BillingInvoice.findById(attempt.invoiceId);
    if (invoice && invoice.status !== 'paid') {
      invoice.status = 'paid';
      invoice.paidAt = new Date();
      await invoice.save();
    }

    await writeAuditLog({
      req,
      action: 'approve_payment',
      resourceType: 'subscription',
      resourceId: attempt.subscriptionId,
      metadata: { attemptId: attempt._id, transactionId: attempt.externalPaymentId }
    });

    res.status(200).json({
      success: true,
      message: 'Subscription payment approved successfully',
      data: attempt
    });
  } catch (error) {
    next(error);
  }
};

export const rejectSubscriptionPayment = async (req, res, next) => {
  try {
    const attempt = await PaymentAttempt.findById(req.params.id);
    if (!attempt) {
      return res.status(404).json({ success: false, message: 'Payment attempt not found' });
    }
    if (attempt.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Payment attempt is not pending' });
    }

    attempt.status = 'failed';
    await attempt.save();

    const subscription = await Subscription.findById(attempt.subscriptionId);
    if (subscription) {
      const paymentEntry = subscription.paymentHistory.find(
        (p) => p.transactionId === attempt.externalPaymentId
      );
      if (paymentEntry) {
        paymentEntry.status = 'failed';
      }
      subscription.billing.paymentStatus = 'failed';
      await subscription.save();
    }

    const invoice = await BillingInvoice.findById(attempt.invoiceId);
    if (invoice && invoice.status !== 'paid') {
      invoice.status = 'failed';
      invoice.failureReason = 'Manual verification rejected by admin';
      await invoice.save();
    }

    await writeAuditLog({
      req,
      action: 'reject_payment',
      resourceType: 'subscription',
      resourceId: attempt.subscriptionId,
      metadata: { attemptId: attempt._id, transactionId: attempt.externalPaymentId }
    });

    res.status(200).json({
      success: true,
      message: 'Subscription payment rejected successfully',
      data: attempt
    });
  } catch (error) {
    next(error);
  }
};

export default {
  getOverview,
  getActivity,
  listClients,
  createClient,
  getClientDetail,
  updateClient,
  setClientStatus,
  archiveClient,
  listUsers,
  createUser,
  updateUser,
  suspendUser,
  listPlans,
  createPlan,
  updatePlan,
  deletePlan,
  listSubscriptions,
  getSubscription,
  createSubscription,
  updateSubscription,
  changeSubscriptionPlan,
  updateTrial,
  cancelSubscription,
  renewSubscription,
  addSubscriptionPayment,
  listPaymentProviders,
  updatePaymentProvider,
  listAllPaymentMethods,
  listPaymentMethods,
  createPaymentMethod,
  updatePaymentMethod,
  deletePaymentMethod,
  listInvoices,
  retryInvoice,
  markInvoicePaidController,
  refundInvoice,
  getConfigs,
  updateConfig,
  getAuditLogs,
  runRenewals,
  handlePaymentWebhook,
  clientsBulkAction,
  usersBulkAction,
  invoicesBulkAction,
  paymentMethodsBulkAction,
  listPendingSubscriptionPayments,
  approveSubscriptionPayment,
  rejectSubscriptionPayment,
};
