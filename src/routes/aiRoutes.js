import express from 'express';
import {
  classifyMessage,
  createKnowledgeArticle,
  draftReply,
  getAISettings,
  getAILogs,
  getKnowledgeArticles,
  generateTemplate,
  improveText,
  softwareHelp,
  suggestVisualFlow,
  summarizeConversation,
  testProvider,
  updateAISettings,
} from '../controllers/aiController.js';
import { protectOrApiKey } from '../middleware/auth.js';
import { validate } from '../middleware/validator.js';
import { ADDON_KEYS, requireAddon } from '../services/addonService.js';
import { ensureAITokens } from '../services/aiTokenService.js';

const router = express.Router();

router.use(protectOrApiKey);
router.use(requireAddon(ADDON_KEYS.AI_ASSISTANCE));
router.use(async (req, res, next) => {
  try {
    const clientId = req.body.clientId || req.query.clientId || req.client?._id || req.user?.clientId;
    await ensureAITokens(clientId, 1);
    return next();
  } catch (error) {
    if (error.code === 'AI_TOKENS_REQUIRED') {
      return res.status(402).json({
        success: false,
        code: 'AI_TOKENS_REQUIRED',
        addonKey: ADDON_KEYS.AI_ASSISTANCE,
        message: 'AI token balance is exhausted. Add AI tokens to continue.',
      });
    }
    return next(error);
  }
});

router.get('/settings', validate, getAISettings);
router.put('/settings', validate, updateAISettings);
router.post('/test-provider', validate, testProvider);
router.post('/draft-reply', validate, draftReply);
router.post('/summarize-conversation', validate, summarizeConversation);
router.post('/classify-message', validate, classifyMessage);
router.post('/generate-template', validate, generateTemplate);
router.post('/improve-text', validate, improveText);
router.post('/suggest-visual-flow', validate, suggestVisualFlow);
router.post('/software-help', validate, softwareHelp);
router.get('/knowledge', validate, getKnowledgeArticles);
router.post('/knowledge', validate, createKnowledgeArticle);
router.get('/logs', validate, getAILogs);

export default router;
