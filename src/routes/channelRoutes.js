import express from 'express';
import {
  getChannels,
  getChannel,
  createChannel,
  sendChannelMessage,
  createChannelCampaign,
  getChannelStats,
  updateChannel,
  deleteChannel,
} from '../controllers/channelController.js';
import { protect, authorize } from '../middleware/auth.js';

const router = express.Router();

// All routes are protected
router.use(protect);

// @route   GET /api/v1/channels
// @desc    Get all channels for a client
// @access  Private
router.get('/', getChannels);

// @route   GET /api/v1/channels/:id
// @desc    Get single channel
// @access  Private
router.get('/:id', getChannel);

// @route   POST /api/v1/channels
// @desc    Create a new channel
// @access  Private
router.post('/', createChannel);

// @route   POST /api/v1/channels/:id/send-message
// @desc    Send message to channel
// @access  Private
router.post('/:id/send-message', sendChannelMessage);

// @route   POST /api/v1/channels/:id/create-campaign
// @desc    Create channel campaign
// @access  Private
router.post('/:id/create-campaign', createChannelCampaign);

// @route   GET /api/v1/channels/:id/stats
// @desc    Get channel stats
// @access  Private
router.get('/:id/stats', getChannelStats);

// @route   PUT /api/v1/channels/:id
// @desc    Update channel
// @access  Private
router.put('/:id', updateChannel);

// @route   DELETE /api/v1/channels/:id
// @desc    Delete channel
// @access  Private
router.delete('/:id', deleteChannel);

export default router;
