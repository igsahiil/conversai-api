import mongoose from 'mongoose';
import SystemAnnouncement from '../models/SystemAnnouncement.js';
import SystemAnnouncementReceipt from '../models/SystemAnnouncementReceipt.js';
import { writeAuditLog } from '../services/auditService.js';
import logger from '../utils/logger.js';

const allowedFields = [
  'title',
  'message',
  'category',
  'severity',
  'status',
  'linkLabel',
  'linkUrl',
  'publishStart',
  'publishEnd',
];

const cleanPayload = (body) => {
  const payload = Object.fromEntries(
    Object.entries(body || {}).filter(([key]) => allowedFields.includes(key))
  );

  if (payload.publishStart === '') payload.publishStart = null;
  if (payload.publishEnd === '') payload.publishEnd = null;
  if (payload.linkLabel === undefined) payload.linkLabel = '';
  if (payload.linkUrl === undefined) payload.linkUrl = '';

  return payload;
};

const activeWindowQuery = (now = new Date()) => ({
  status: 'active',
  $and: [
    { $or: [{ publishStart: null }, { publishStart: { $lte: now } }] },
    { $or: [{ publishEnd: null }, { publishEnd: { $gte: now } }] },
  ],
});

export const listAnnouncements = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 20), 100);
    const query = {};

    if (req.query.status) query.status = req.query.status;
    if (req.query.category) query.category = req.query.category;
    if (req.query.severity) query.severity = req.query.severity;
    if (req.query.search) {
      const searchRegex = { $regex: req.query.search, $options: 'i' };
      query.$or = [{ title: searchRegex }, { message: searchRegex }];
    }

    const [data, total] = await Promise.all([
      SystemAnnouncement.find(query)
        .populate('createdBy', 'name email phoneNumber')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      SystemAnnouncement.countDocuments(query),
    ]);

    res.status(200).json({
      success: true,
      count: data.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data,
    });
  } catch (error) {
    next(error);
  }
};

export const createAnnouncement = async (req, res, next) => {
  try {
    const announcement = await SystemAnnouncement.create({
      ...cleanPayload(req.body),
      createdBy: req.user._id,
    });

    await writeAuditLog({
      req,
      action: 'created',
      resourceType: 'system_announcement',
      resourceId: announcement._id,
      resourceLabel: announcement.title,
      after: announcement.toObject(),
    });

    res.status(201).json({
      success: true,
      message: 'Announcement created',
      data: announcement,
    });
  } catch (error) {
    next(error);
  }
};

export const updateAnnouncement = async (req, res, next) => {
  try {
    const before = await SystemAnnouncement.findById(req.params.id);
    if (!before) {
      return res.status(404).json({ success: false, message: 'Announcement not found' });
    }

    const announcement = await SystemAnnouncement.findByIdAndUpdate(
      req.params.id,
      cleanPayload(req.body),
      { new: true, runValidators: true }
    );

    await writeAuditLog({
      req,
      action: 'updated',
      resourceType: 'system_announcement',
      resourceId: announcement._id,
      resourceLabel: announcement.title,
      before: before.toObject(),
      after: announcement.toObject(),
    });

    res.status(200).json({
      success: true,
      message: 'Announcement updated',
      data: announcement,
    });
  } catch (error) {
    next(error);
  }
};

export const archiveAnnouncement = async (req, res, next) => {
  try {
    const announcement = await SystemAnnouncement.findByIdAndUpdate(
      req.params.id,
      { status: 'archived' },
      { new: true }
    );

    if (!announcement) {
      return res.status(404).json({ success: false, message: 'Announcement not found' });
    }

    await writeAuditLog({
      req,
      action: 'archived',
      resourceType: 'system_announcement',
      resourceId: announcement._id,
      resourceLabel: announcement.title,
    });

    res.status(200).json({
      success: true,
      message: 'Announcement archived',
      data: announcement,
    });
  } catch (error) {
    next(error);
  }
};

export const getActiveAnnouncements = async (req, res, next) => {
  try {
    const receipts = await SystemAnnouncementReceipt.find({
      userId: req.user._id,
      $or: [{ readAt: { $ne: null } }, { dismissedAt: { $ne: null } }],
    }).select('announcementId');

    const acknowledgedIds = receipts.map((receipt) => receipt.announcementId);
    const announcements = await SystemAnnouncement.find({
      ...activeWindowQuery(),
      _id: { $nin: acknowledgedIds },
    }).sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: announcements.length,
      data: announcements,
    });
  } catch (error) {
    logger.error(`Get active system announcements error: ${error.message}`);
    next(error);
  }
};

export const markAnnouncementRead = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid announcement id' });
    }

    const announcement = await SystemAnnouncement.findById(req.params.id);
    if (!announcement) {
      return res.status(404).json({ success: false, message: 'Announcement not found' });
    }

    const now = new Date();
    const receipt = await SystemAnnouncementReceipt.findOneAndUpdate(
      { announcementId: announcement._id, userId: req.user._id },
      { $set: { readAt: now, dismissedAt: now } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.status(200).json({
      success: true,
      message: 'Announcement dismissed',
      data: receipt,
    });
  } catch (error) {
    logger.error(`Mark system announcement read error: ${error.message}`);
    next(error);
  }
};

export default {
  listAnnouncements,
  createAnnouncement,
  updateAnnouncement,
  archiveAnnouncement,
  getActiveAnnouncements,
  markAnnouncementRead,
};
