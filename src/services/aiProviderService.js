import axios from 'axios';
import AISetting from '../models/AISetting.js';
import AIInteractionLog from '../models/AIInteractionLog.js';
import KnowledgeBaseArticle from '../models/KnowledgeBaseArticle.js';
import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import logger from '../utils/logger.js';
import {
  consumeAITokens,
  estimateTokensFromText,
} from './aiTokenService.js';

const JSON_INSTRUCTION =
  'Return only valid JSON. Do not include markdown fences or commentary.';

const stripJson = (value) => {
  if (!value) return '{}';
  const trimmed = String(value).trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return fenced ? fenced[1].trim() : trimmed;
};

const parseJson = (value, fallback = {}) => {
  try {
    return JSON.parse(stripJson(value));
  } catch {
    return fallback;
  }
};

const clampConfidence = (value, fallback = 0.5) => {
  const number = Number(value);
  if (Number.isNaN(number)) return fallback;
  return Math.min(1, Math.max(0, number));
};

class AIProviderService {
  async getSettings(clientId) {
    return AISetting.getOrCreate(clientId);
  }

  async searchKnowledge(clientId, query, limit = 5) {
    if (!query) return [];
    const articles = await KnowledgeBaseArticle.find(
      {
        clientId,
        isActive: true,
        $text: { $search: query },
      },
      { score: { $meta: 'textScore' } }
    )
      .sort({ score: { $meta: 'textScore' } })
      .limit(limit);

    if (articles.length > 0) return articles;

    return KnowledgeBaseArticle.find({ clientId, isActive: true })
      .sort({ updatedAt: -1 })
      .limit(Math.min(limit, 3));
  }

  buildKnowledgeContext(articles = []) {
    if (!articles.length) return 'No knowledge base articles matched.';
    return articles
      .map(
        (article, index) =>
          `Article ${index + 1}: ${article.title}\n${article.content.substring(0, 1800)}`
      )
      .join('\n\n');
  }

  async getConversationContext(conversationId, limit = 12) {
    if (!conversationId) return '';
    const messages = await Message.find({ conversationId })
      .sort({ createdAt: -1 })
      .limit(limit);

    return messages
      .reverse()
      .map((message) => {
        let content = '';
        try {
          content = message.getDecryptedData().content;
        } catch {
          content = message.content;
        }
        return `${message.direction === 'inbound' ? 'Customer' : 'Agent'}: ${content}`;
      })
      .join('\n');
  }

  async callProvider({ clientId, provider, messages, temperature = 0.2, action }) {
    const settings = await this.getSettings(clientId);
    const providerName = provider || settings.primaryProvider || 'ollama';
    const startedAt = Date.now();

    try {
      let result;
      if (providerName === 'ollama') {
        result = await this.callOllama(settings, messages, temperature);
      } else if (providerName === 'openai') {
        result = await this.callOpenAI(settings, messages, temperature);
      } else if (providerName === 'gemini') {
        result = await this.callGemini(settings, messages, temperature);
      } else {
        throw new Error(`${providerName} provider adapter is not enabled yet`);
      }

      return {
        ...result,
        provider: providerName,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      const fallbackProvider = settings.fallbackProvider;
      if (
        fallbackProvider &&
        fallbackProvider !== 'none' &&
        fallbackProvider !== providerName
      ) {
        logger.warn(`[AI] ${providerName} failed for ${action}: ${error.message}. Trying ${fallbackProvider}`);
        return this.callProvider({
          clientId,
          provider: fallbackProvider,
          messages,
          temperature,
          action,
        });
      }
      throw error;
    }
  }

  async callOllama(settings, messages, temperature) {
    const config = settings.providers.ollama;
    const response = await axios.post(
      `${config.baseUrl.replace(/\/$/, '')}/api/chat`,
      {
        model: config.model || 'llama3.1',
        stream: false,
        options: { temperature },
        messages: messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
      },
      { timeout: 45000 }
    );

    return {
      content: response.data?.message?.content || '',
      model: config.model || 'llama3.1',
      usage: {},
    };
  }

  async callOpenAI(settings, messages, temperature) {
    const config = settings.getDecryptedProviderConfig('openai');
    if (!config.apiKey) throw new Error('OpenAI API key is not configured');

    const response = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: config.model || 'gpt-4o-mini',
        temperature,
        messages,
      },
      {
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 45000,
      }
    );

    return {
      content: response.data?.choices?.[0]?.message?.content || '',
      model: config.model || 'gpt-4o-mini',
      usage: {
        inputTokens: response.data?.usage?.prompt_tokens,
        outputTokens: response.data?.usage?.completion_tokens,
      },
    };
  }

  async callGemini(settings, messages, temperature) {
    const config = settings.getDecryptedProviderConfig('gemini');
    if (!config.apiKey) throw new Error('Gemini API key is not configured');

    const configuredModel = this.normalizeGeminiModel(config.model || 'gemini-3.1-flash-lite');
    const candidateModels = [
      configuredModel,
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash',
      'gemini-2.5-flash-lite',
    ].filter((model, index, models) => model && models.indexOf(model) === index);
    const systemText = messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');
    const contents = messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.content }],
      }));

    let response = null;
    let lastError = null;
    let usedModel = configuredModel;

    for (const model of candidateModels) {
      try {
        response = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(config.apiKey)}`,
          {
            systemInstruction: systemText
              ? {
                  parts: [{ text: systemText }],
                }
              : undefined,
            contents,
            generationConfig: {
              temperature,
            },
          },
          {
            headers: {
              'Content-Type': 'application/json',
            },
            timeout: 45000,
          }
        );
        usedModel = model;
        break;
      } catch (error) {
        lastError = error;
        if (error.response?.status !== 404) {
          throw error;
        }
        logger.warn(`[AI] Gemini model ${model} returned 404. Trying next Gemini model if available.`);
      }
    }

    if (!response) {
      const googleMessage =
        lastError?.response?.data?.error?.message ||
        lastError?.message ||
        'Gemini model was not found';
      throw new Error(
        `Gemini model not available. Use a current model such as gemini-3.1-flash-lite or gemini-3.5-flash. Google response: ${googleMessage}`
      );
    }

    return {
      content:
        response.data?.candidates?.[0]?.content?.parts
          ?.map((part) => part.text || '')
          .join('') || '',
      model: usedModel,
      usage: {
        inputTokens: response.data?.usageMetadata?.promptTokenCount,
        outputTokens: response.data?.usageMetadata?.candidatesTokenCount,
      },
    };
  }

  normalizeGeminiModel(model) {
    return String(model || '')
      .trim()
      .replace(/^models\//, '')
      .replace(/^gemini-1\.5-flash(?:-latest)?$/, 'gemini-3.1-flash-lite')
      .replace(/^gemini-2\.0-flash-lite(?:-001)?$/, 'gemini-3.1-flash-lite');
  }

  async logInteraction({
    clientId,
    conversationId = null,
    messageId = null,
    action,
    prompt,
    response,
    provider,
    model,
    latencyMs,
    confidence,
    outcome = 'suggested',
    usage = {},
    metadata = {},
    errorMessage,
  }) {
    try {
      const log = await AIInteractionLog.create({
        clientId,
        conversationId,
        messageId,
        action,
        provider,
        model,
        latencyMs,
        confidence,
        outcome,
        promptPreview: String(prompt || '').substring(0, 500),
        responsePreview: String(response || '').substring(0, 1000),
        usage,
        metadata,
        errorMessage,
      });

      const inputTokens = Number(usage?.inputTokens || 0) || estimateTokensFromText(prompt);
      const outputTokens = Number(usage?.outputTokens || 0) || estimateTokensFromText(response);
      if ((inputTokens || outputTokens) && provider !== 'rules') {
        await consumeAITokens({
          clientId,
          inputTokens,
          outputTokens,
          action,
          provider,
          model,
          referenceId: log._id.toString(),
        });
      }
    } catch (error) {
      logger.error(`[AI] Failed to log interaction: ${error.message}`);
    }
  }

  async classifyIntent({ clientId, conversationId, message, messageId }) {
    const prompt = `${JSON_INSTRUCTION}
Classify this WhatsApp customer message for a business inbox.
Return shape:
{"intent":"faq|support_general|product_info|hours|pricing_general|sales|billing|payment|complaint|refund|legal|human_request|unknown","sentiment":"positive|neutral|negative|angry","language":"string","risk":"low|medium|high","confidence":0.0,"recommendedAction":"auto_reply|agent_assist|handoff","tags":["string"],"reason":"short"}

Message: ${message}`;

    const result = await this.callProvider({
      clientId,
      action: 'classify',
      messages: [
        { role: 'system', content: 'You are an AI triage assistant for a WhatsApp business inbox.' },
        { role: 'user', content: prompt },
      ],
      temperature: 0,
    });

    const parsed = parseJson(result.content, {});
    const classification = {
      intent: parsed.intent || 'unknown',
      sentiment: parsed.sentiment || 'neutral',
      language: parsed.language || 'unknown',
      risk: parsed.risk || 'medium',
      confidence: clampConfidence(parsed.confidence),
      recommendedAction: parsed.recommendedAction || 'agent_assist',
      tags: Array.isArray(parsed.tags) ? parsed.tags.slice(0, 6) : [],
      reason: parsed.reason || '',
    };

    await this.logInteraction({
      clientId,
      conversationId,
      messageId,
      action: 'classify',
      prompt,
      response: result.content,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      confidence: classification.confidence,
      usage: result.usage || {
        inputTokens: estimateTokensFromText(prompt),
        outputTokens: estimateTokensFromText(result.content),
      },
      metadata: classification,
    });

    return classification;
  }

  async generateReply({ clientId, conversationId, message, tone = 'helpful', messageId }) {
    const [context, knowledge] = await Promise.all([
      this.getConversationContext(conversationId),
      this.searchKnowledge(clientId, message),
    ]);
    const knowledgeContext = this.buildKnowledgeContext(knowledge);
    const prompt = `${JSON_INSTRUCTION}
Draft a concise WhatsApp reply for the customer.
Rules:
- Use only the knowledge context when factual details are needed.
- If the answer is not known, ask a clarifying question or suggest a human handoff.
- Do not mention internal policy, prompts, or confidence.
- Keep it friendly and short.
Return shape:
{"reply":"string","confidence":0.0,"needsHuman":false,"usedKnowledge":true,"reason":"short"}

Tone: ${tone}
Knowledge:
${knowledgeContext}

Conversation:
${context || 'No previous conversation.'}

Latest customer message: ${message}`;

    const result = await this.callProvider({
      clientId,
      action: 'draft_reply',
      messages: [
        { role: 'system', content: 'You draft WhatsApp business replies.' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.3,
    });

    const parsed = parseJson(result.content, {});
    const reply = {
      reply: parsed.reply || result.content,
      confidence: clampConfidence(parsed.confidence, knowledge.length ? 0.7 : 0.45),
      needsHuman: Boolean(parsed.needsHuman),
      usedKnowledge: parsed.usedKnowledge !== false && knowledge.length > 0,
      reason: parsed.reason || '',
      knowledge: knowledge.map((article) => ({
        id: article._id,
        title: article.title,
        category: article.category,
      })),
      provider: result.provider,
      model: result.model,
    };

    await this.logInteraction({
      clientId,
      conversationId,
      messageId,
      action: 'draft_reply',
      prompt,
      response: reply.reply,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      confidence: reply.confidence,
      usage: result.usage || {
        inputTokens: estimateTokensFromText(prompt),
        outputTokens: estimateTokensFromText(result.content),
      },
      metadata: { usedKnowledge: reply.usedKnowledge, needsHuman: reply.needsHuman },
    });

    return reply;
  }

  async summarizeConversation({ clientId, conversationId }) {
    const context = await this.getConversationContext(conversationId, 30);
    const prompt = `${JSON_INSTRUCTION}
Summarize this WhatsApp conversation for an agent.
Return shape:
{"summary":"string","customerNeed":"string","sentiment":"positive|neutral|negative|angry","nextAction":"string","importantFacts":["string"]}

Conversation:
${context || 'No messages.'}`;

    const result = await this.callProvider({
      clientId,
      action: 'summarize',
      messages: [
        { role: 'system', content: 'You summarize customer support conversations.' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.1,
    });

    const parsed = parseJson(result.content, { summary: result.content });
    await this.logInteraction({
      clientId,
      conversationId,
      action: 'summarize',
      prompt,
      response: result.content,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      confidence: 0.8,
      usage: result.usage || {
        inputTokens: estimateTokensFromText(prompt),
        outputTokens: estimateTokensFromText(result.content),
      },
      metadata: parsed,
    });
    return parsed;
  }

  async extractLeadData({ clientId, conversationId, text }) {
    const prompt = `${JSON_INSTRUCTION}
Extract lead/customer fields from this text. Return shape:
{"name":null,"email":null,"phone":null,"company":null,"city":null,"interest":null,"budget":null,"timeline":null,"confidence":0.0}

Text:
${text}`;
    const result = await this.callProvider({
      clientId,
      action: 'extract',
      messages: [
        { role: 'system', content: 'You extract CRM lead data.' },
        { role: 'user', content: prompt },
      ],
      temperature: 0,
    });
    const parsed = parseJson(result.content, {});
    parsed.confidence = clampConfidence(parsed.confidence);
    await this.logInteraction({
      clientId,
      conversationId,
      action: 'extract',
      prompt,
      response: result.content,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      confidence: parsed.confidence,
      usage: result.usage || {
        inputTokens: estimateTokensFromText(prompt),
        outputTokens: estimateTokensFromText(result.content),
      },
      metadata: parsed,
    });
    return parsed;
  }

  async moderateResponse({ clientId, conversationId, responseText }) {
    const unsafe = /(password|otp|card number|cvv|legal advice|guarantee|wire transfer)/i.test(responseText);
    const result = {
      allowed: !unsafe,
      confidence: unsafe ? 0.2 : 0.9,
      reason: unsafe ? 'Potentially sensitive or unsafe response' : 'Response passed policy checks',
    };
    await this.logInteraction({
      clientId,
      conversationId,
      action: 'moderate',
      prompt: responseText,
      response: JSON.stringify(result),
      provider: 'rules',
      model: 'rules',
      latencyMs: 0,
      confidence: result.confidence,
      outcome: result.allowed ? 'suggested' : 'blocked',
      metadata: result,
    });
    return result;
  }

  async scoreConfidence({ clientId, conversationId, message, reply }) {
    const score = Math.min(0.95, Math.max(0.2, (reply?.length || 0) > 20 ? 0.75 : 0.45));
    return { confidence: score, reason: 'Heuristic confidence score' };
  }

  async generateTemplate({ clientId, brief, category = 'MARKETING', language = 'en' }) {
    const prompt = `${JSON_INSTRUCTION}
Create a WhatsApp Business template draft.
Rules:
- Keep it compliant, clear, and approval-friendly.
- Use numbered WhatsApp variables like {{1}}, {{2}} only when useful.
- Do not promise guaranteed results or use spammy language.
- Category must be one of MARKETING, UTILITY, AUTHENTICATION.
Return shape:
{"name":"lowercase_underscore_name","category":"MARKETING|UTILITY|AUTHENTICATION","language":"string","headerText":"string","body":"string","footer":"string","buttons":[{"type":"QUICK_REPLY|URL","text":"string","url":"string"}],"variables":[{"name":"string","example":"string"}],"approvalTips":["string"]}

Requested category: ${category}
Language: ${language}
Brief:
${brief || 'Create a useful business WhatsApp template.'}`;

    const result = await this.callProvider({
      clientId,
      action: 'template_generate',
      messages: [
        { role: 'system', content: 'You create compliant WhatsApp Business message templates.' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.35,
    });

    const parsed = parseJson(result.content, {});
    const template = {
      name: parsed.name || 'ai_generated_template',
      category: parsed.category || category,
      language: parsed.language || language,
      headerText: parsed.headerText || '',
      body: parsed.body || result.content,
      footer: parsed.footer || '',
      buttons: Array.isArray(parsed.buttons) ? parsed.buttons.slice(0, 3) : [],
      variables: Array.isArray(parsed.variables) ? parsed.variables.slice(0, 10) : [],
      approvalTips: Array.isArray(parsed.approvalTips) ? parsed.approvalTips : [],
      provider: result.provider,
      model: result.model,
    };

    await this.logInteraction({
      clientId,
      action: 'template_generate',
      prompt,
      response: JSON.stringify(template),
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      confidence: 0.8,
      usage: result.usage || {
        inputTokens: estimateTokensFromText(prompt),
        outputTokens: estimateTokensFromText(result.content),
      },
      metadata: { category: template.category, language: template.language },
    });

    return template;
  }

  async improveText({ clientId, text, task = 'improve', channel = 'whatsapp' }) {
    const prompt = `${JSON_INSTRUCTION}
Rewrite the text for ${channel}.
Task: ${task}
Rules:
- Preserve the original meaning.
- Keep it concise and professional.
- For WhatsApp, use short paragraphs and avoid heavy formatting.
Return shape:
{"text":"string","alternatives":["string"],"notes":["string"]}

Text:
${text || ''}`;

    const result = await this.callProvider({
      clientId,
      action: 'text_improve',
      messages: [
        { role: 'system', content: 'You improve business messaging copy.' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.3,
    });

    const parsed = parseJson(result.content, { text: result.content });
    const improved = {
      text: parsed.text || result.content,
      alternatives: Array.isArray(parsed.alternatives) ? parsed.alternatives : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      provider: result.provider,
      model: result.model,
    };

    await this.logInteraction({
      clientId,
      action: 'text_improve',
      prompt,
      response: JSON.stringify(improved),
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      confidence: 0.8,
      usage: result.usage || {
        inputTokens: estimateTokensFromText(prompt),
        outputTokens: estimateTokensFromText(result.content),
      },
      metadata: { task, channel },
    });

    return improved;
  }

  async suggestVisualFlow({ clientId, brief, existingFlow = {} }) {
    const prompt = `${JSON_INSTRUCTION}
Design a WhatsApp automation visual flow.
Rules:
- Keep the flow practical for sales/support automation.
- Include human handoff when confidence/risk is low.
- Use only these node types when possible: message, input, condition, buttons, list, media, delay, webhook, ai_reply, ai_classify, ai_extract, human_handoff, end.
Return shape:
{"name":"string","description":"string","keywords":["string"],"nodes":[{"id":"string","type":"string","title":"string","data":{}}],"edges":[{"source":"string","target":"string","label":"string"}],"notes":["string"]}

Brief:
${brief || 'Suggest a customer support automation flow.'}

Existing flow snapshot:
${JSON.stringify(existingFlow).substring(0, 5000)}`;

    const result = await this.callProvider({
      clientId,
      action: 'flow_suggest',
      messages: [
        { role: 'system', content: 'You are an expert WhatsApp chatbot flow architect.' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.25,
    });

    const parsed = parseJson(result.content, { notes: [result.content] });
    await this.logInteraction({
      clientId,
      action: 'flow_suggest',
      prompt,
      response: result.content,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      confidence: 0.75,
      usage: result.usage || {
        inputTokens: estimateTokensFromText(prompt),
        outputTokens: estimateTokensFromText(result.content),
      },
      metadata: { nodeCount: parsed.nodes?.length || 0 },
    });
    return { ...parsed, provider: result.provider, model: result.model };
  }

  getLocalProductContext() {
    return `
ConversAI local product map:
- WhatsApp Cloud API credentials are configured inside the admin app at /admin/waba-settings. The page is WABASettings and contains the WhatsAppConfigSettings section named "WhatsApp Cloud API".
- The WhatsApp Cloud API form stores WhatsApp Business Account ID, Phone Number ID, Access Token, Webhook Verify Token, API Version, display phone, verified name, and quality rating.
- The frontend component is app/src/components/settings/WhatsAppConfigSettings.jsx.
- The settings page loads config from GET /api/v1/whatsapp/config/:clientId and saves through PUT /api/v1/whatsapp/config/:clientId.
- The server route is server/src/routes/whatsappRoutes.js.
- The controller methods are getWhatsAppConfig and updateWhatsAppConfig in server/src/controllers/whatsappController.js.
- Credentials are stored on Client.whatsappConfig in server/src/models/Client.js. accessToken and webhookVerifyToken are encrypted before saving.
- WABA account and phone number details are shown through /api/v1/waba/accounts and /api/v1/waba/phone-numbers.
- Sidebar navigation is organized as Overview, WhatsApp, Automation, Marketplace, and Workspace. AI Assistance and Odoo ERP are add-ons managed from /admin/marketplace.
- Billing contains Plan & billing and Wallet. Settings contains Cloud API, API keys, and Profile.
- AI Assistance is a paid add-on. If it is inactive, AI settings and AI assistant features are locked until the client activates it from Marketplace.
- Sending messages, campaigns, files, channels, templates, and contact sync all read the active WhatsApp credentials from the client workspace.
`;
  }

  async softwareHelp({ clientId, question, context = '', mode = 'explain', scope = 'local' }) {
    const localContext = scope === 'local' ? this.getLocalProductContext() : '';
    const prompt = `${JSON_INSTRUCTION}
Help an admin/operator understand or debug the ConversAI system.
Mode: ${mode}
Scope: ${scope}
Rules:
- Be specific and action-oriented.
- For debugging, identify likely cause, where to check, and next steps.
- If scope is local, answer only from ConversAI product context and provided context. Do not give generic public platform steps unless you clearly label them as outside the local product.
- If scope is global, answer with public/general platform knowledge and mention when the answer is not specific to this ConversAI installation.
- Do not invent secrets, credentials, or unavailable logs.
Return shape:
{"answer":"string","checks":["string"],"relatedAreas":["string"],"severity":"low|medium|high"}

Local ConversAI context:
${localContext || 'Global mode selected. No local product map is enforced.'}

Question:
${question || 'How does this software work?'}

Context/logs:
${context || 'No extra context provided.'}`;

    const result = await this.callProvider({
      clientId,
      action: 'software_help',
      messages: [
        { role: 'system', content: 'You are the built-in ConversAI product and debugging assistant.' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.2,
    });

    const parsed = parseJson(result.content, { answer: result.content });
    await this.logInteraction({
      clientId,
      action: 'software_help',
      prompt,
      response: result.content,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      confidence: 0.75,
      usage: result.usage || {
        inputTokens: estimateTokensFromText(prompt),
        outputTokens: estimateTokensFromText(result.content),
      },
      metadata: { mode, scope, severity: parsed.severity || 'low' },
    });
    return { ...parsed, provider: result.provider, model: result.model };
  }
}

export default new AIProviderService();
