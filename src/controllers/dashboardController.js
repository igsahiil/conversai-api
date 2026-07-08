import Client from '../models/Client.js';
import Message from '../models/Message.js';
import Contact from '../models/Contact.js';
import Template from '../models/Template.js';
import WhatsAppNumber from '../models/WhatsAppNumber.js';
import Notification from '../models/Notification.js';
import Wallet from '../models/Wallet.js';
import Campaign from '../models/Campaign.js';
import Group from '../models/Group.js';
import logger from '../utils/logger.js';
import { fromPaise } from '../services/walletService.js';

const rangeToDays = (range) => {
  if (range === '24h') return 1;
  if (range === '30d') return 30;
  if (range === '90d') return 90;
  return 7;
};

const formatBucket = (date, days) => {
  const value = new Date(date);
  if (days === 1) {
    return `${String(value.getHours()).padStart(2, '0')}:00`;
  }
  return value.toLocaleDateString('en-IN', { weekday: days <= 7 ? 'short' : undefined, day: days > 7 ? '2-digit' : undefined, month: days > 7 ? 'short' : undefined });
};

const buildBuckets = (days) => {
  const now = new Date();
  if (days === 1) {
    return Array.from({ length: 24 }, (_, hour) => ({
      key: `${String(hour).padStart(2, '0')}:00`,
      name: `${String(hour).padStart(2, '0')}:00`,
      delivered: 0,
      failed: 0,
      value: 0,
    }));
  }

  return Array.from({ length: days }, (_, index) => {
    const date = new Date(now);
    date.setDate(now.getDate() - (days - 1 - index));
    const name = formatBucket(date, days);
    return { key: name, name, delivered: 0, failed: 0, value: 0 };
  });
};

const canAccessClient = (user, client) =>
  user.role === 'super-admin' ||
  client.userId.toString() === user._id.toString() ||
  client.teamMembers?.some((memberId) => memberId.toString() === user._id.toString());

export const getClientDashboard = async (req, res, next) => {
  try {
    const { clientId, range = '7d', phoneNumberId } = req.query;
    if (!clientId) {
      return res.status(400).json({ success: false, message: 'clientId is required' });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({ success: false, message: 'Client not found' });
    }
    if (!canAccessClient(req.user, client)) {
      return res.status(403).json({ success: false, message: 'Not authorized to view this dashboard' });
    }

    const days = rangeToDays(range);
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const previousStartDate = new Date(startDate);
    previousStartDate.setDate(previousStartDate.getDate() - days);
    const messageScope = phoneNumberId ? { phoneNumberId } : {};
    const contactScope = phoneNumberId ? { phoneNumberId } : {};
    const selectedNumber = phoneNumberId
      ? await WhatsAppNumber.findOne({ clientId, phoneNumberId }).select('whatsappBusinessAccountId').lean()
      : null;
    const templateScope = selectedNumber?.whatsappBusinessAccountId
      ? { whatsappBusinessAccountId: selectedNumber.whatsappBusinessAccountId }
      : {};

    const [
      totalMessages,
      previousMessages,
      deliveredMessages,
      failedMessages,
      activeNumbers,
      totalContacts,
      queuedMessages,
      templateQueued,
      mediaQueued,
      failedRetries,
      wallet,
      recentNotifications,
      messageBuckets,
      hourlyBuckets,
      templateSummary,
      sentMessages,
      readMessages,
      contactBuckets,
      activeCampaigns,
      pausedCampaigns,
      failedCampaigns,
      rejectedTemplates,
      pendingTemplates,
      campaignPerformance,
      topTemplates,
      topNumberBuckets,
      topGroups,
    ] = await Promise.all([
      Message.countDocuments({ clientId, ...messageScope, createdAt: { $gte: startDate } }),
      Message.countDocuments({ clientId, ...messageScope, createdAt: { $gte: previousStartDate, $lt: startDate } }),
      Message.countDocuments({ clientId, ...messageScope, status: { $in: ['delivered', 'read'] }, createdAt: { $gte: startDate } }),
      Message.countDocuments({ clientId, ...messageScope, status: 'failed', createdAt: { $gte: startDate } }),
      WhatsAppNumber.countDocuments({ clientId, status: 'active' }),
      Contact.countDocuments({ clientId, ...contactScope }),
      Message.countDocuments({ clientId, ...messageScope, status: 'queued' }),
      Message.countDocuments({ clientId, ...messageScope, status: 'queued', type: 'template' }),
      Message.countDocuments({ clientId, ...messageScope, status: 'queued', type: { $in: ['image', 'video', 'document', 'audio'] } }),
      Message.countDocuments({ clientId, ...messageScope, status: 'failed', retryCount: { $gt: 0 } }),
      Wallet.findOne({ clientId }),
      Notification.find({ clientId }).sort({ createdAt: -1 }).limit(6),
      Message.aggregate([
        { $match: { clientId: client._id, ...messageScope, createdAt: { $gte: startDate } } },
        {
          $group: {
            _id: days === 1 ? { hour: { $hour: '$createdAt' } } : { day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } } },
            delivered: { $sum: { $cond: [{ $in: ['$status', ['delivered', 'read']] }, 1, 0] } },
            read: { $sum: { $cond: [{ $eq: ['$status', 'read'] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
            total: { $sum: 1 },
          },
        },
      ]),
      Message.aggregate([
        { $match: { clientId: client._id, ...messageScope, createdAt: { $gte: startDate } } },
        { $group: { _id: { hour: { $hour: '$createdAt' } }, value: { $sum: 1 } } },
      ]),
      Template.aggregate([
        { $match: { clientId: client._id, ...templateScope } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Message.countDocuments({ clientId, ...messageScope, status: 'sent', createdAt: { $gte: startDate } }),
      Message.countDocuments({ clientId, ...messageScope, status: 'read', createdAt: { $gte: startDate } }),
      Contact.aggregate([
        { $match: { clientId: client._id, ...contactScope, createdAt: { $gte: startDate } } },
        {
          $group: {
            _id: days === 1 ? { hour: { $hour: '$createdAt' } } : { day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } } },
            contacts: { $sum: 1 },
          },
        },
      ]),
      Campaign.countDocuments({ clientId, ...(phoneNumberId ? { phoneNumberId } : {}), status: { $in: ['running', 'scheduled'] } }),
      Campaign.countDocuments({ clientId, ...(phoneNumberId ? { phoneNumberId } : {}), status: 'paused' }),
      Campaign.countDocuments({ clientId, ...(phoneNumberId ? { phoneNumberId } : {}), status: 'failed' }),
      Template.countDocuments({ clientId, ...templateScope, status: 'REJECTED' }),
      Template.countDocuments({ clientId, ...templateScope, status: 'PENDING' }),
      Campaign.find({ clientId, ...(phoneNumberId ? { phoneNumberId } : {}) })
        .sort({ updatedAt: -1 })
        .limit(5)
        .select('name type status progress results updatedAt createdAt')
        .lean(),
      Template.find({ clientId, ...templateScope })
        .sort({ usageCount: -1, lastUsed: -1, updatedAt: -1 })
        .limit(5)
        .select('name category status usageCount lastUsed')
        .lean(),
      Message.aggregate([
        { $match: { clientId: client._id, createdAt: { $gte: startDate } } },
        {
          $group: {
            _id: '$phoneNumberId',
            total: { $sum: 1 },
            delivered: { $sum: { $cond: [{ $in: ['$status', ['delivered', 'read']] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
          },
        },
        { $sort: { total: -1 } },
        { $limit: 5 },
      ]),
      Group.find({ clientId, isActive: true })
        .sort({ contactCount: -1, updatedAt: -1 })
        .limit(5)
        .select('name type contactCount stats')
        .lean(),
    ]);

    const deliverySeries = buildBuckets(days);
    const deliveryMap = new Map(deliverySeries.map((bucket) => [bucket.key, bucket]));
    messageBuckets.forEach((row) => {
      const key = days === 1 ? `${String(row._id.hour).padStart(2, '0')}:00` : formatBucket(row._id.day, days);
      const bucket = deliveryMap.get(key);
      if (bucket) {
        bucket.delivered = row.delivered;
        bucket.failed = row.failed;
        bucket.sent = row.total;
        bucket.read = row.read;
        bucket.value = row.total;
      }
    });

    const contactSeries = buildBuckets(days).map((bucket) => ({ ...bucket, contacts: 0 }));
    const contactMap = new Map(contactSeries.map((bucket) => [bucket.key, bucket]));
    contactBuckets.forEach((row) => {
      const key = days === 1 ? `${String(row._id.hour).padStart(2, '0')}:00` : formatBucket(row._id.day, days);
      const bucket = contactMap.get(key);
      if (bucket) bucket.contacts = row.contacts;
    });

    const hourlySeries = buildBuckets(1);
    hourlyBuckets.forEach((row) => {
      const key = `${String(row._id.hour).padStart(2, '0')}:00`;
      const bucket = hourlySeries.find((item) => item.key === key);
      if (bucket) bucket.value = row.value;
    });

    const deliveryRate = totalMessages > 0 ? Math.round((deliveredMessages / totalMessages) * 1000) / 10 : 0;
    const readRate = totalMessages > 0 ? Math.round((readMessages / totalMessages) * 1000) / 10 : 0;
    const failureRate = totalMessages > 0 ? Math.round((failedMessages / totalMessages) * 1000) / 10 : 0;
    const previousChange = previousMessages > 0 ? Math.round(((totalMessages - previousMessages) / previousMessages) * 1000) / 10 : totalMessages > 0 ? 100 : 0;
    const templateCounts = templateSummary.reduce((result, row) => ({ ...result, [String(row._id || 'unknown').toLowerCase()]: row.count }), {});
    const walletBalance = wallet ? fromPaise(wallet.balancePaise - wallet.reservedPaise) : 0;

    const phoneNumberIds = topNumberBuckets.map((row) => row._id).filter(Boolean);
    const topNumberDocs = phoneNumberIds.length
      ? await WhatsAppNumber.find({ clientId, phoneNumberId: { $in: phoneNumberIds } })
        .select('phoneNumberId phoneNumber name status')
        .lean()
      : [];
    const numberMap = new Map(topNumberDocs.map((number) => [number.phoneNumberId, number]));

    const alerts = [
      !activeNumbers && {
        id: 'whatsapp-disconnected',
        title: 'WhatsApp number disconnected',
        description: 'Connect at least one WhatsApp Business number to send messages.',
        severity: 'critical',
        actionLabel: 'Connect',
        actionPath: '/admin/waba-settings',
      },
      walletBalance < 100 && {
        id: 'wallet-low',
        title: 'Wallet balance is low',
        description: `Usable balance is ${fromPaise(wallet?.balancePaise - wallet?.reservedPaise || 0)} INR.`,
        severity: 'warning',
        actionLabel: 'Recharge',
        actionPath: '/admin/wallet',
      },
      failedMessages > 0 && {
        id: 'failed-messages',
        title: 'Failed messages need review',
        description: `${failedMessages} messages failed in the selected period.`,
        severity: failedMessages > 10 ? 'critical' : 'warning',
        actionLabel: 'Review',
        actionPath: '/admin/messages',
      },
      queuedMessages > 0 && {
        id: 'queued-backlog',
        title: 'Queue backlog detected',
        description: `${queuedMessages} messages are waiting in the local queue.`,
        severity: queuedMessages > 100 ? 'critical' : 'warning',
        actionLabel: 'View queue',
        actionPath: '/admin/messages',
      },
      rejectedTemplates > 0 && {
        id: 'rejected-templates',
        title: 'Rejected templates',
        description: `${rejectedTemplates} templates were rejected by Meta.`,
        severity: 'warning',
        actionLabel: 'Fix templates',
        actionPath: '/admin/templates',
      },
      pendingTemplates > 0 && {
        id: 'pending-templates',
        title: 'Templates pending approval',
        description: `${pendingTemplates} templates are waiting for review.`,
        severity: 'info',
        actionLabel: 'View templates',
        actionPath: '/admin/templates',
      },
      (pausedCampaigns + failedCampaigns) > 0 && {
        id: 'campaign-issues',
        title: 'Campaigns need attention',
        description: `${pausedCampaigns} paused and ${failedCampaigns} failed campaigns.`,
        severity: failedCampaigns > 0 ? 'critical' : 'warning',
        actionLabel: 'View campaigns',
        actionPath: '/admin/campaigns/group-messaging',
      },
    ].filter(Boolean);

    const nextActions = [
      { id: 'recharge-wallet', label: 'Recharge wallet', path: '/admin/wallet', tone: walletBalance < 100 ? 'warning' : 'neutral' },
      { id: 'connect-number', label: 'Connect WhatsApp number', path: '/admin/waba-settings', tone: activeNumbers ? 'neutral' : 'critical' },
      { id: 'review-failures', label: 'Review failed messages', path: '/admin/messages', tone: failedMessages ? 'warning' : 'neutral' },
      { id: 'view-campaigns', label: 'View campaigns', path: '/admin/campaigns/group-messaging', tone: activeCampaigns ? 'success' : 'neutral' },
      { id: 'fix-templates', label: 'Fix rejected templates', path: '/admin/templates', tone: rejectedTemplates ? 'warning' : 'neutral' },
    ];

    res.status(200).json({
      success: true,
      data: {
        health: {
          totalMessages,
          messageChange: previousChange,
          deliveryRate,
          readRate,
          failureRate,
          activeContacts: totalContacts,
          walletBalance,
          activeCampaigns,
          activeNumbers,
        },
        alerts,
        messageTrend: deliverySeries.map((bucket) => ({
          name: bucket.name,
          sent: bucket.value,
          delivered: bucket.delivered,
          read: bucket.read || 0,
          failed: bucket.failed,
        })),
        deliveryQuality: [
          { name: 'Delivered', value: deliveryRate },
          { name: 'Read', value: readRate },
          { name: 'Failed', value: failureRate },
        ],
        contactGrowth: contactSeries,
        campaignPerformance: campaignPerformance.map((campaign) => ({
          id: campaign._id,
          name: campaign.name,
          type: campaign.type,
          status: campaign.status,
          sent: campaign.progress?.sentCount || 0,
          delivered: campaign.progress?.deliveredCount || 0,
          read: campaign.progress?.readCount || 0,
          failed: campaign.progress?.failedCount || 0,
          total: campaign.progress?.totalRecipients || 0,
          updatedAt: campaign.updatedAt || campaign.createdAt,
        })),
        topTemplates: topTemplates.map((template) => ({
          id: template._id,
          name: template.name,
          category: template.category,
          status: template.status,
          usageCount: template.usageCount || 0,
          lastUsed: template.lastUsed,
        })),
        topNumbers: topNumberBuckets.map((row) => {
          const number = numberMap.get(row._id);
          return {
            phoneNumberId: row._id,
            name: number?.name || number?.phoneNumber || row._id || 'Unknown number',
            phoneNumber: number?.phoneNumber || row._id || '',
            status: number?.status || 'unknown',
            total: row.total,
            delivered: row.delivered,
            failed: row.failed,
          };
        }),
        topGroups: topGroups.map((group) => ({
          id: group._id,
          name: group.name,
          type: group.type,
          contactCount: group.contactCount || 0,
          totalMessages: group.stats?.totalMessages || 0,
          averageEngagementScore: group.stats?.averageEngagementScore || 0,
        })),
        nextActions,
        stats: {
          totalMessages,
          messageChange: previousChange,
          activeNumbers,
          totalContacts,
          deliveryRate,
          failedMessages,
          walletBalance,
        },
        messageData: deliverySeries,
        usageData: hourlySeries,
        queueItems: [
          { label: 'Template messages', value: templateQueued, status: templateQueued > 0 ? 'Queued' : 'Clear' },
          { label: 'Media messages', value: mediaQueued, status: mediaQueued > 0 ? 'Queued' : 'Clear' },
          { label: 'Failed retries', value: failedRetries, status: failedRetries > 0 ? 'Review' : 'Clear' },
        ],
        recentActivity: recentNotifications.map((item) => ({
          id: item._id,
          title: item.title,
          description: item.description,
          time: item.createdAt,
          tone: item.type === 'wallet' ? 'warning' : item.action === 'failed' ? 'warning' : 'neutral',
        })),
        templateSummary: {
          approved: templateCounts.approved || 0,
          pending: templateCounts.pending || 0,
          rejected: templateCounts.rejected || 0,
          draft: templateCounts.draft || 0,
        },
        queueSize: queuedMessages,
      },
    });
  } catch (error) {
    logger.error(`Client dashboard error: ${error.message}`);
    next(error);
  }
};

export default { getClientDashboard };
