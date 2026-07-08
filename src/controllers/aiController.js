import AISetting from '../models/AISetting.js';
import AIInteractionLog from '../models/AIInteractionLog.js';
import KnowledgeBaseArticle from '../models/KnowledgeBaseArticle.js';
import Client from '../models/Client.js';
import Conversation from '../models/Conversation.js';
import aiProviderService from '../services/aiProviderService.js';
import logger from '../utils/logger.js';

const getAuthorizedClient = async (req, clientId) => {
  const client = await Client.findById(clientId);
  if (!client) {
    const error = new Error('Client not found');
    error.statusCode = 404;
    throw error;
  }

  if (
    req.user.role !== 'admin' &&
    req.user.role !== 'super-admin' &&
    client.userId.toString() !== req.user._id.toString()
  ) {
    const error = new Error('Not authorized for this client');
    error.statusCode = 403;
    throw error;
  }

  return client;
};

export const getAISettings = async (req, res, next) => {
  try {
    const { clientId } = req.query;
    await getAuthorizedClient(req, clientId);
    const settings = await AISetting.getOrCreate(clientId);
    res.status(200).json({ success: true, data: settings.toSafeObject() });
  } catch (error) {
    logger.error(`Get AI settings error: ${error.message}`);
    next(error);
  }
};

export const updateAISettings = async (req, res, next) => {
  try {
    const { clientId, ...updates } = req.body;
    await getAuthorizedClient(req, clientId);
    const settings = await AISetting.getOrCreate(clientId);

    if (updates.mode) settings.mode = updates.mode;
    if (updates.primaryProvider) settings.primaryProvider = updates.primaryProvider;
    if (updates.fallbackProvider) settings.fallbackProvider = updates.fallbackProvider;
    if (updates.autopilot) {
      settings.autopilot = {
        ...settings.autopilot.toObject?.() || settings.autopilot,
        ...updates.autopilot,
      };
    }
    if (updates.providers) {
      Object.entries(updates.providers).forEach(([provider, config]) => {
        settings.providers[provider] = {
          ...settings.providers[provider].toObject?.() || settings.providers[provider],
          ...config,
        };
      });
    }

    await settings.save();
    res.status(200).json({
      success: true,
      message: 'AI settings updated',
      data: settings.toSafeObject(),
    });
  } catch (error) {
    logger.error(`Update AI settings error: ${error.message}`);
    next(error);
  }
};

export const testProvider = async (req, res, next) => {
  try {
    const { clientId, provider } = req.body;
    await getAuthorizedClient(req, clientId);
    const result = await aiProviderService.callProvider({
      clientId,
      provider,
      action: 'test',
      messages: [
        { role: 'system', content: 'You are a concise assistant.' },
        { role: 'user', content: 'Reply with JSON: {"ok":true,"message":"AI provider connected"}' },
      ],
      temperature: 0,
    });
    res.status(200).json({
      success: true,
      message: 'AI provider connected',
      data: {
        provider: result.provider,
        model: result.model,
        latencyMs: result.latencyMs,
        response: result.content,
      },
    });
  } catch (error) {
    logger.error(`Test AI provider error: ${error.message}`);
    next(error);
  }
};

export const draftReply = async (req, res, next) => {
  try {
    const { clientId, conversationId, message, tone } = req.body;
    await getAuthorizedClient(req, clientId);
    const conversation = conversationId ? await Conversation.findById(conversationId) : null;
    const result = await aiProviderService.generateReply({
      clientId,
      conversationId,
      message: message || conversation?.lastMessagePreview || '',
      tone,
    });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    logger.error(`Draft AI reply error: ${error.message}`);
    next(error);
  }
};

export const summarizeConversation = async (req, res, next) => {
  try {
    const { clientId, conversationId } = req.body;
    await getAuthorizedClient(req, clientId);
    const result = await aiProviderService.summarizeConversation({ clientId, conversationId });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    logger.error(`Summarize conversation error: ${error.message}`);
    next(error);
  }
};

export const classifyMessage = async (req, res, next) => {
  try {
    const { clientId, conversationId, message } = req.body;
    await getAuthorizedClient(req, clientId);
    const result = await aiProviderService.classifyIntent({ clientId, conversationId, message });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    logger.error(`Classify message error: ${error.message}`);
    next(error);
  }
};

export const generateTemplate = async (req, res, next) => {
  try {
    const { clientId, brief, category, language } = req.body;
    await getAuthorizedClient(req, clientId);
    const result = await aiProviderService.generateTemplate({ clientId, brief, category, language });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    logger.error(`Generate AI template error: ${error.message}`);
    next(error);
  }
};

export const improveText = async (req, res, next) => {
  try {
    const { clientId, text, task, channel } = req.body;
    await getAuthorizedClient(req, clientId);
    const result = await aiProviderService.improveText({ clientId, text, task, channel });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    logger.error(`Improve AI text error: ${error.message}`);
    next(error);
  }
};

export const suggestVisualFlow = async (req, res, next) => {
  try {
    const { clientId, brief, existingFlow } = req.body;
    await getAuthorizedClient(req, clientId);
    const result = await aiProviderService.suggestVisualFlow({ clientId, brief, existingFlow });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    logger.error(`Suggest AI visual flow error: ${error.message}`);
    next(error);
  }
};

export const softwareHelp = async (req, res, next) => {
  try {
    const { clientId, question, context, mode, scope } = req.body;
    await getAuthorizedClient(req, clientId);
    const result = await aiProviderService.softwareHelp({ clientId, question, context, mode, scope });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    logger.error(`AI software help error: ${error.message}`);
    next(error);
  }
};

export const createKnowledgeArticle = async (req, res, next) => {
  try {
    const { clientId, title, content, category, tags } = req.body;
    await getAuthorizedClient(req, clientId);
    const article = await KnowledgeBaseArticle.create({
      clientId,
      title,
      content,
      category: category || 'General',
      tags: Array.isArray(tags) ? tags : [],
    });
    res.status(201).json({ success: true, message: 'Knowledge article created', data: article });
  } catch (error) {
    logger.error(`Create AI knowledge article error: ${error.message}`);
    next(error);
  }
};

export const getKnowledgeArticles = async (req, res, next) => {
  try {
    const { clientId, search } = req.query;
    await getAuthorizedClient(req, clientId);
    const query = { clientId, isActive: true };
    if (search) {
      query.$text = { $search: search };
    }
    const articles = await KnowledgeBaseArticle.find(query)
      .sort(search ? { score: { $meta: 'textScore' } } : { updatedAt: -1 })
      .limit(100);
    res.status(200).json({ success: true, count: articles.length, data: articles });
  } catch (error) {
    logger.error(`Get AI knowledge articles error: ${error.message}`);
    next(error);
  }
};

export const getAILogs = async (req, res, next) => {
  try {
    const { clientId, conversationId, action, outcome } = req.query;
    await getAuthorizedClient(req, clientId);
    const query = { clientId };
    if (conversationId) query.conversationId = conversationId;
    if (action) query.action = action;
    if (outcome) query.outcome = outcome;
    const logs = await AIInteractionLog.find(query)
      .sort({ createdAt: -1 })
      .limit(parseInt(req.query.limit) || 100);
    res.status(200).json({ success: true, count: logs.length, data: logs });
  } catch (error) {
    logger.error(`Get AI logs error: ${error.message}`);
    next(error);
  }
};

export default {
  getAISettings,
  updateAISettings,
  testProvider,
  draftReply,
  summarizeConversation,
  classifyMessage,
  generateTemplate,
  improveText,
  suggestVisualFlow,
  softwareHelp,
  createKnowledgeArticle,
  getKnowledgeArticles,
  getAILogs,
};
