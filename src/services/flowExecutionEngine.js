import VisualBotFlow from '../models/VisualBotFlow.js';
import FlowSession from '../models/FlowSession.js';
import FlowWebhook from '../models/FlowWebhook.js';
import Contact from '../models/Contact.js';
import Client from '../models/Client.js';
import Message from '../models/Message.js';
import Conversation from '../models/Conversation.js';
import WhatsAppFlow from '../models/WhatsAppFlow.js';
import logger from '../utils/logger.js';
import axios from 'axios';
import { sendWhatsAppFlowMessage, sendWhatsAppMessage, sendInteractiveButtons, sendInteractiveList } from '../utils/whatsappSender.js';
import { emitNewMessage, emitConversationUpdate } from './socketService.js';
import aiProviderService from './aiProviderService.js';
import { resolveWhatsAppCredentials } from '../utils/whatsappCredentials.js';
import { normalizePhoneNumber } from '../utils/phoneNumber.js';

export function isFlowAllowedForNumber(flow, phoneNumberId) {
  if (!flow?.trigger?.phoneNumberIds || !Array.isArray(flow.trigger.phoneNumberIds) || flow.trigger.phoneNumberIds.length === 0) {
    return true;
  }
  return flow.trigger.phoneNumberIds.includes(phoneNumberId);
}

class FlowExecutionEngine {
  /**
   * Main entry point for flow execution
   */
  async executeFlow(phoneNumber, message, messageType, interactiveResponse = null, phoneNumberId = null) {
    try {
      phoneNumber = normalizePhoneNumber(phoneNumber);
      logger.info(`[FlowEngine] Processing message from ${phoneNumber}: "${message}"`);

      // Find conversation first (customerPhone is not encrypted)
      logger.info(`[FlowEngine] Looking for conversation with customerPhone: ${phoneNumber} and phoneNumberId: ${phoneNumberId}`);
      const query = { customerPhone: phoneNumber };
      if (phoneNumberId) {
        query.phoneNumberId = phoneNumberId;
      }
      const conversation = await Conversation.findOne(query);
      
      if (!conversation) {
        logger.warn(`[FlowEngine] Conversation not found for: ${phoneNumber}`);
        // Try to find any conversation to debug
        const anyConv = await Conversation.findOne().limit(1);
        if (anyConv) {
          logger.info(`[FlowEngine] Sample conversation customerPhone format: ${anyConv.customerPhone}`);
        }
        return { success: false, error: 'Conversation not found' };
      }

      logger.info(`[FlowEngine] Found conversation: ${conversation._id}, contactId: ${conversation.contactId}`);

      // Get contact from conversation
      const contact = await Contact.findById(conversation.contactId);
      if (!contact) {
        logger.warn(`[FlowEngine] Contact not found for conversation contactId: ${conversation.contactId}`);
        return { success: false, error: 'Contact not found' };
      }

      logger.info(`[FlowEngine] Found contact: ${contact._id}`);


      const client = await Client.findById(contact.clientId);
      if (!client || !client.isWhatsAppConnected()) {
        logger.warn(`[FlowEngine] Client not connected: ${contact.clientId}`);
        return { success: false, error: 'Client not connected' };
      }

      // Check for active session
      let session = await FlowSession.findOne({
        phoneNumber,
        status: 'active',
        $or: [
          { conversationId: conversation._id },
          { conversationId: { $exists: false } },
          { conversationId: null }
        ]
      }).sort({ startedAt: -1 });

      // If active session exists, continue it
      if (session) {
        logger.info(`[FlowEngine] Continuing session: ${session._id}`);
        return await this.continueSession(session, message, messageType, interactiveResponse);
      }

      // No active session, try to match a flow trigger
      const matchedFlow = await this.matchFlowTrigger(client._id, message, messageType, phoneNumberId);
      if (!matchedFlow) {
        logger.info(`[FlowEngine] No matching flow found for: "${message}"`);
        return { success: false, error: 'No matching flow' };
      }

      // Start new session
      logger.info(`[FlowEngine] Starting new flow: ${matchedFlow.name}`);
      return await this.startNewSession(matchedFlow, contact, phoneNumber, conversation._id);
    } catch (error) {
      logger.error(`[FlowEngine] Execution error: ${error.message}`);
      logger.error(error.stack);
      return { success: false, error: error.message };
    }
  }

  /**
   * Match incoming message to flow trigger
   */
  async matchFlowTrigger(clientId, message, messageType, phoneNumberId = null) {
    const flows = await VisualBotFlow.find({
      clientId,
      status: 'published',
      'settings.isActive': true,
    }).sort({ 'settings.priority': -1 });

    for (const flow of flows) {
      if (phoneNumberId && !isFlowAllowedForNumber(flow, phoneNumberId)) {
        continue;
      }

      const trigger = flow.trigger;

      switch (trigger.type) {
        case 'keyword':
          // Use exact word matching and limit to short messages (1-3 words)
          const messageWords = message.toLowerCase().split(/\s+/).filter(word => word.length > 0);
          
          // Only trigger if message has 3 or fewer words
          if (messageWords.length <= 3) {
            if (trigger.keywords.some(keyword => 
              messageWords.includes(keyword.toLowerCase().trim())
            )) {
              return flow;
            }
          }
          break;

        case 'specific_message':
          if (message.toLowerCase() === trigger.pattern?.toLowerCase()) {
            return flow;
          }
          break;

        case 'all_messages':
          return flow;

        case 'button_click':
          if (messageType === 'interactive') {
            return flow;
          }
          break;
      }
    }

    return null;
  }

  /**
   * Start a new flow session
   */
  async startNewSession(flow, contact, phoneNumber, conversationId = null, initialVariables = {}) {
    try {
      const sessionTimeout = flow.settings.sessionTimeout || 30;
      const expiresAt = new Date(Date.now() + sessionTimeout * 60 * 1000);

      const session = await FlowSession.create({
        flowId: flow._id,
        clientId: flow.clientId,
        contactId: contact._id,
        phoneNumber,
        conversationId,
        sessionData: {
          phoneNumber,
          ...initialVariables,
        },
        currentNode: {
          nodeId: flow.flowData.startNode,
          nodeType: 'start',
          enteredAt: new Date(),
        },
        expiresAt,
        metadata: {
          flowVersion: flow.version,
        },
      });

      logger.info(`[FlowEngine] Session created: ${session._id}`);

      // Execute the start node
      return await this.executeNode(session, flow, flow.flowData.startNode, null);
    } catch (error) {
      logger.error(`[FlowEngine] Start session error: ${error.message}`);
      throw error;
    }
  }

  /**
   * Continue an existing session
   */
  async continueSession(session, message, messageType, interactiveResponse) {
    try {
      // Update activity
      await session.updateActivity();

      // Check if session expired
      if (session.expiresAt && new Date() > session.expiresAt) {
        logger.info(`[FlowEngine] Session expired: ${session._id}`);
        await session.abandon();
        return { success: false, error: 'Session expired' };
      }

      // Load flow
      const flow = await VisualBotFlow.findById(session.flowId);
      if (!flow) {
        logger.error(`[FlowEngine] Flow not found: ${session.flowId}`);
        await session.abandon();
        return { success: false, error: 'Flow not found' };
      }

      // Get current node
      const currentNodeId = session.currentNode.nodeId;
      const currentNode = flow.flowData.nodes.get(currentNodeId);

      if (!currentNode) {
        logger.error(`[FlowEngine] Node not found: ${currentNodeId}`);
        await session.abandon();
        return { success: false, error: 'Node not found' };
      }

      // Process user input based on node type
      return await this.processUserInput(session, flow, currentNode, message, messageType, interactiveResponse);
    } catch (error) {
      logger.error(`[FlowEngine] Continue session error: ${error.message}`);
      throw error;
    }
  }

  /**
   * Process user input for current node
   */
  async processUserInput(session, flow, node, message, messageType, interactiveResponse) {
    const startTime = Date.now();

    try {
      let nextNodeId = null;
      let response = null;

      switch (node.type) {
        case 'input':
          // Store user input
          const variableName = node.data.variableName || 'user_input';
          await session.setVariable(variableName, message);
          
          // Validate input if validation rules exist
          if (node.data.validation) {
            const isValid = await this.validateInput(message, node.data.validation);
            if (!isValid) {
              response = await this.sendMessage(session, node.data.errorMessage || 'Invalid input. Please try again.');
              return { success: true, response, waitingForInput: true };
            }
          }

          nextNodeId = node.next || this.getNextNodeFromEdges(flow, node.id);
          logger.info(`[FlowEngine] Input node ${node.id} - next property: ${nextNodeId} (node.next=${node.next})`);
          response = { type: 'input_received', value: message };
          break;

        case 'buttons':
        case 'list':
          // Handle button/list selection
          const selectedOption = this.findSelectedOption(node.data.options, message, interactiveResponse);
          if (selectedOption) {
            const selectedValue = selectedOption.value || selectedOption.label;
            const buttonVarName = node.data.variableName || 'selected_option';
            await session.setVariable(buttonVarName, selectedValue);
            await session.setVariable('selected_option', selectedValue);
            logger.info(`[FlowEngine] Button selected: "${selectedValue}" stored as "${buttonVarName}"`);
            nextNodeId = selectedOption.next || node.next;
            response = { type: 'option_selected', value: selectedValue };
          } else {
            // Invalid selection, show options again
            return await this.executeNode(session, flow, node.id, null);
          }
          break;

        case 'condition':
          // Evaluate condition and determine next node
          nextNodeId = await this.evaluateCondition(session, node.data.condition);
          response = { type: 'condition_evaluated', nextNode: nextNodeId };
          break;

        default:
          // For other node types, just move to next
          nextNodeId = node.next;
          response = { type: 'processed' };
      }

      // Record in execution path
      const duration = Date.now() - startTime;
      await session.addToPath(node.id, node.type, message, response, duration);

      // Execute next node if exists
      if (nextNodeId) {
        logger.info(`[FlowEngine] Moving to next node: ${nextNodeId}`);
        return await this.executeNode(session, flow, nextNodeId, message);
      }

      logger.info(`[FlowEngine] No next node, flow waiting for input or completed`);
      return { success: true, response };
    } catch (error) {
      logger.error(`[FlowEngine] Process input error: ${error.message}`);
      throw error;
    }
  }

  /**
   * Execute a specific node
   */
  async executeNode(session, flow, nodeId, userInput) {
    const startTime = Date.now();

    try {
      const node = flow.flowData.nodes.get(nodeId);
      if (!node) {
        logger.error(`[FlowEngine] Node not found: ${nodeId}`);
        return { success: false, error: 'Node not found' };
      }

      logger.info(`[FlowEngine] Executing node: ${nodeId} (${node.type})`);

      // Update session current node
      await session.moveToNode(nodeId, node.type);

      let response = null;
      let nextNodeId = node.next || this.getNextNodeFromEdges(flow, node.id);

      switch (node.type) {
        case 'message':
          response = await this.executeMessageNode(session, node);
          break;

        case 'input':
          response = await this.executeInputNode(session, node);
          return { success: true, response, waitingForInput: true };

        case 'buttons':
          response = await this.executeButtonsNode(session, node);
          return { success: true, response, waitingForInput: true };

        case 'list':
          response = await this.executeListNode(session, node);
          return { success: true, response, waitingForInput: true };

        case 'condition':
          nextNodeId = await this.evaluateCondition(session, node.data.condition);
          response = { type: 'condition', nextNode: nextNodeId };
          break;

        case 'webhook':
          response = await this.executeWebhookNode(session, node);
          break;

        case 'delay':
          await this.executeDelayNode(node);
          response = { type: 'delay', duration: node.data.duration };
          break;

        case 'assign_agent':
          response = await this.executeAssignAgentNode(session, node);
          break;

        case 'media':
          response = await this.executeMediaNode(session, node);
          break;

        case 'whatsapp_flow':
          response = await this.executeWhatsAppFlowNode(session, node);
          return { success: true, response, waitingForFlowResponse: true };

        case 'ai_reply':
          response = await this.executeAIReplyNode(session, node, userInput);
          break;

        case 'ai_classify':
          response = await this.executeAIClassifyNode(session, node, userInput);
          nextNodeId = response.nextNode || nextNodeId;
          break;

        case 'ai_extract':
          response = await this.executeAIExtractNode(session, node, userInput);
          break;

        case 'human_handoff':
          response = await this.executeHumanHandoffNode(session, node);
          return { success: true, response, handoff: true };

        case 'end':
          await session.complete();
          response = { type: 'flow_completed' };
          return { success: true, response, completed: true };

        default:
          logger.warn(`[FlowEngine] Unknown node type: ${node.type}`);
          response = { type: 'unknown' };
      }

      // Record in execution path
      const duration = Date.now() - startTime;
      await session.addToPath(nodeId, node.type, userInput, response, duration);

      // Continue to next node if not waiting for input
      if (nextNodeId && !['input', 'buttons', 'list'].includes(node.type)) {
        return await this.executeNode(session, flow, nextNodeId, null);
      }

      return { success: true, response };
    } catch (error) {
      logger.error(`[FlowEngine] Execute node error: ${error.message}`);
      
      // Record error
      session.errors.push({
        nodeId,
        errorType: error.name,
        errorMessage: error.message,
        stack: error.stack,
      });
      await session.save();

      throw error;
    }
  }

  /**
   * Execute message node
   */
  async executeMessageNode(session, node) {
    const message = await this.replaceVariables(node.data.text, session);
    return await this.sendMessage(session, message);
  }

  /**
   * Execute input node
   */
  async executeInputNode(session, node) {
    const message = await this.replaceVariables(node.data.ask, session);
    return await this.sendMessage(session, message);
  }

  /**
   * Execute buttons node
   */
  async executeButtonsNode(session, node) {
    const bodyText = await this.replaceVariables(node.data.text, session);
    const buttons = node.data.options.slice(0, 3).map(opt => ({
      id: opt.id,
      title: opt.label.substring(0, 20),
    }));

    return await this.sendInteractiveMessage(session, bodyText, 'buttons', { buttons });
  }

  /**
   * Execute list node
   */
  async executeListNode(session, node) {
    const bodyText = await this.replaceVariables(node.data.text, session);
    const sections = [{
      title: node.data.listTitle || 'Options',
      rows: node.data.options.map(opt => ({
        id: opt.id,
        title: opt.label.substring(0, 24),
        description: opt.description?.substring(0, 72),
      })),
    }];

    return await this.sendInteractiveMessage(session, bodyText, 'list', { 
      sections, 
      buttonText: node.data.buttonText || 'Choose' 
    });
  }

  /**
   * Execute webhook node
   * Supports both FlowWebhook document config and inline node.data config
   */
  async executeWebhookNode(session, node) {
    let webhookDoc = null;
    try {
      webhookDoc = await FlowWebhook.findOne({
        flowId: session.flowId,
        nodeId: node.id,
      });

      let url, method, headers = {}, body, timeout, responseMapping;

      if (webhookDoc) {
        // Use FlowWebhook document configuration
        url = webhookDoc.url;
        method = webhookDoc.method;
        webhookDoc.headers?.forEach((value, key) => { headers[key] = value; });
        body = await this.replaceVariables(webhookDoc.body, session);
        timeout = webhookDoc.timeout;
        responseMapping = webhookDoc.responseMapping;
      } else if (node.data?.url) {
        // Inline webhook — URL stored directly in node.data
        const baseUrl = process.env.BASE_URL || `http://localhost:${process.env.PORT || 5000}`;
        url = node.data.url.replace('{{BASE_URL}}', baseUrl);
        method = node.data.method || 'POST';
        headers = { 'Content-Type': 'application/json', ...(node.data.headers || {}) };
        timeout = node.data.timeout || 30000;
        responseMapping = node.data.responseMapping || null;

        // Build body: collect all session variables + phoneNumber
        const sessionVars = { phoneNumber: session.phoneNumber };
        session.sessionData?.forEach((value, key) => { sessionVars[key] = value; });
        body = node.data.body
          ? await this.replaceVariables(JSON.stringify(node.data.body), session)
          : sessionVars;
      } else {
        logger.warn(`[FlowEngine] No webhook config found for node: ${node.id}`);
        return { type: 'webhook_not_found' };
      }

      logger.info(`[FlowEngine] Calling webhook: ${url}`);
      const startTime = Date.now();

      const response = await axios({ method, url, headers, data: body, timeout });
      const duration = Date.now() - startTime;

      // Update analytics for FlowWebhook documents
      if (webhookDoc) {
        webhookDoc.analytics.totalCalls++;
        webhookDoc.analytics.successfulCalls++;
        webhookDoc.analytics.averageResponseTime =
          (webhookDoc.analytics.averageResponseTime * (webhookDoc.analytics.totalCalls - 1) + duration) / webhookDoc.analytics.totalCalls;
        webhookDoc.analytics.lastCalled = new Date();
        await webhookDoc.save();
      }

      // Map response fields to session variables
      if (responseMapping) {
        const entries = responseMapping.forEach
          ? (fn) => responseMapping.forEach(fn)
          : (fn) => Object.entries(responseMapping).forEach(([field, varName]) => fn(varName, field));
        entries(async (sessionVar, responseField) => {
          const value = this.getNestedValue(response.data, responseField);
          await session.setVariable(sessionVar, value);
        });
      }

      logger.info(`[FlowEngine] Webhook success (${duration}ms): ${url}`);
      return { type: 'webhook_success', data: response.data };
    } catch (error) {
      logger.error(`[FlowEngine] Webhook error: ${error.message}`);
      if (webhookDoc) {
        webhookDoc.analytics.totalCalls++;
        webhookDoc.analytics.failedCalls++;
        await webhookDoc.save();
      }
      return { type: 'webhook_error', error: error.message };
    }
  }

  /**
   * Execute delay node
   */
  async executeDelayNode(node) {
    const duration = node.data.duration || 1000;
    await new Promise(resolve => setTimeout(resolve, duration));
    return { type: 'delay_completed', duration };
  }

  /**
   * Execute assign agent node
   */
  async executeAssignAgentNode(session, node) {
    // Implementation for assigning to human agent
    const message = node.data.message || 'Connecting you to an agent...';
    await this.sendMessage(session, message);
    
    // Mark session as paused
    session.status = 'paused';
    await session.save();

    return { type: 'agent_assigned' };
  }

  /**
   * Execute media node
   */
  async executeMediaNode(session, node) {
    const caption = await this.replaceVariables(node.data.caption || '', session);
    // Implementation for sending media
    return { type: 'media_sent', mediaType: node.data.mediaType };
  }

  /**
   * Execute native WhatsApp Flow node.
   */
  async executeWhatsAppFlowNode(session, node) {
    const flow = await WhatsAppFlow.findOne({
      _id: node.data.flowId,
      clientId: session.clientId,
    });

    if (!flow || !flow.whatsappFlowId) {
      const fallback = node.data.fallbackMessage || 'This form is not available right now.';
      await this.sendMessage(session, fallback);
      return { type: 'whatsapp_flow_unavailable' };
    }

    const prefillData = {};
    Object.entries(node.data.prefillData || {}).forEach(([key, value]) => {
      prefillData[key] = typeof value === 'string'
        ? value.replace(/\{\{(\w+)\}\}/g, (match, variableName) => session.getVariable(variableName) ?? match)
        : value;
    });

    const bodyText = await this.replaceVariables(
      node.data.bodyText || `Please complete ${flow.name}.`,
      session
    );

    const phoneNumberId = await this.getPhoneNumberId(session);

    const whatsappResponse = await sendWhatsAppFlowMessage(
      session.phoneNumber,
      flow,
      {
        bodyText,
        headerText: node.data.headerText,
        footerText: node.data.footerText,
        ctaText: node.data.ctaText || 'Open',
        mode: node.data.mode || 'published',
        screen: node.data.screen,
        prefillData,
        phoneNumberId,
      },
      session.clientId
    );

    await this.saveFlowMessage(session, flow, node, bodyText, whatsappResponse);

    return {
      type: 'whatsapp_flow_sent',
      flowId: flow._id,
      whatsappFlowId: flow.whatsappFlowId,
    };
  }

  async executeAIReplyNode(session, node, userInput) {
    const latestMessage = userInput || session.getVariable('user_input') || session.getVariable('last_message') || '';
    const result = await aiProviderService.generateReply({
      clientId: session.clientId,
      conversationId: await this.getConversationId(session),
      message: latestMessage || node.data.prompt || 'Help the customer.',
      tone: node.data.tone || 'helpful',
    });

    await session.setVariable(node.data.responseVariable || 'ai_reply', result.reply);
    await session.setVariable('ai_confidence', result.confidence);

    if (node.data.sendReply !== false) {
      await this.sendMessage(session, result.reply);
    }

    return {
      type: 'ai_reply',
      confidence: result.confidence,
      needsHuman: result.needsHuman,
      reply: result.reply,
    };
  }

  async executeAIClassifyNode(session, node, userInput) {
    const text = userInput || session.getVariable('user_input') || session.getVariable('last_message') || '';
    const result = await aiProviderService.classifyIntent({
      clientId: session.clientId,
      conversationId: await this.getConversationId(session),
      message: text,
    });

    await session.setVariable(node.data.intentVariable || 'ai_intent', result.intent);
    await session.setVariable(node.data.sentimentVariable || 'ai_sentiment', result.sentiment);
    await session.setVariable(node.data.confidenceVariable || 'ai_confidence', result.confidence);

    const routes = node.data.routes || {};
    const nextNode = routes[result.intent] || (result.risk === 'high' ? node.data.handoffNode : node.next);
    return { type: 'ai_classify', ...result, nextNode };
  }

  async executeAIExtractNode(session, node, userInput) {
    const text = userInput || session.getVariable('user_input') || session.getVariable('last_message') || '';
    const result = await aiProviderService.extractLeadData({
      clientId: session.clientId,
      conversationId: await this.getConversationId(session),
      text,
    });

    await Promise.all(
      Object.entries(result).map(([key, value]) => {
        if (value !== null && value !== undefined && key !== 'confidence') {
          return session.setVariable(`${node.data.variablePrefix || 'lead'}_${key}`, value);
        }
        return Promise.resolve();
      })
    );
    await session.setVariable('ai_extract_confidence', result.confidence);

    return { type: 'ai_extract', fields: result };
  }

  async executeHumanHandoffNode(session, node) {
    const message = node.data.message || 'I am connecting you with a human agent. Please wait.';
    await this.sendMessage(session, message);
    session.status = 'paused';
    await session.save();

    const conversation = await Conversation.findOne({
      clientId: session.clientId,
      customerPhone: session.phoneNumber,
    });
    if (conversation) {
      conversation.pipelineStatus = 'open';
      conversation.priority = node.data.priority || 'high';
      await conversation.save();
    }

    return { type: 'human_handoff', message };
  }

  async getConversationId(session) {
    const conversation = await Conversation.findOne({
      clientId: session.clientId,
      customerPhone: session.phoneNumber,
    }).select('_id');
    return conversation?._id || null;
  }

  async saveFlowMessage(session, flow, node, bodyText, whatsappResponse) {
    const client = await Client.findById(session.clientId);
    const phoneNumberId = await this.getPhoneNumberId(session);
    const whatsappCreds = await resolveWhatsAppCredentials(client, phoneNumberId);

    let conversation = await Conversation.findOne({
      clientId: session.clientId,
      phoneNumberId: whatsappCreds.phoneNumberId,
      customerPhone: session.phoneNumber,
    });

    if (!conversation) {
      conversation = await Conversation.create({
        clientId: session.clientId,
        phoneNumberId: whatsappCreds.phoneNumberId,
        customerPhone: session.phoneNumber,
        lastMessagePreview: bodyText.substring(0, 100),
        lastMessageTime: new Date(),
        unreadCount: 0,
      });
    }

    const messageDoc = await Message.create({
      from: whatsappCreds.phoneNumberId,
      to: session.phoneNumber,
      content: bodyText,
      type: 'interactive',
      status: 'sent',
      direction: 'outbound',
      phoneNumberId: whatsappCreds.phoneNumberId,
      clientId: session.clientId,
      conversationId: conversation._id,
      whatsappMessageId: whatsappResponse.messages?.[0]?.id,
      metadata: {
        isBotMessage: true,
        source: 'visual_bot_flow',
        interactiveType: 'whatsapp_flow',
        whatsappFlowId: flow.whatsappFlowId,
        whatsappFlowName: flow.name,
        ctaText: node.data.ctaText || 'Open',
      },
      botFlow: {
        flowId: session.flowId,
        sessionId: session._id,
        nodeId: node.id,
        stepType: 'whatsapp_flow',
        isAutomated: true,
      },
      sentAt: new Date(),
    });

    conversation.lastMessagePreview = bodyText.substring(0, 100);
    conversation.lastMessageTime = new Date();
    conversation.lastMessageId = messageDoc._id;
    await conversation.save();

    return messageDoc;
  }

  async handleWhatsAppFlowResponse(phoneNumber, responseData, interactiveResponse = null, phoneNumberId = null) {
    phoneNumber = normalizePhoneNumber(phoneNumber);
    const sessionQuery = {
      phoneNumber,
      status: 'active',
      'currentNode.nodeType': 'whatsapp_flow',
    };

    if (phoneNumberId) {
      const conversation = await Conversation.findOne({
        customerPhone: phoneNumber,
        phoneNumberId,
      });
      if (conversation) {
        sessionQuery.$or = [
          { conversationId: conversation._id },
          { conversationId: { $exists: false } },
          { conversationId: null }
        ];
      }
    }

    const session = await FlowSession.findOne(sessionQuery).sort({ startedAt: -1 });

    if (!session) {
      return { success: false, error: 'No active WhatsApp Flow session' };
    }

    await session.updateActivity();
    const flow = await VisualBotFlow.findById(session.flowId);
    if (!flow) {
      await session.abandon();
      return { success: false, error: 'Flow not found' };
    }

    const node = flow.flowData.nodes.get(session.currentNode.nodeId);
    if (!node) {
      await session.abandon();
      return { success: false, error: 'Node not found' };
    }

    await session.setVariable(node.data.responseVariable || 'whatsapp_flow_response', responseData);

    for (const [responseKey, variableName] of Object.entries(node.data.responseVariableMap || {})) {
      if (variableName && responseData?.[responseKey] !== undefined) {
        await session.setVariable(variableName, responseData[responseKey]);
      }
    }

    const contact = await Contact.findById(session.contactId);
    if (contact) {
      Object.entries(node.data.responseVariableMap || {}).forEach(([responseKey, fieldName]) => {
        if (fieldName && responseData?.[responseKey] !== undefined) {
          contact.customFields.set(fieldName, String(responseData[responseKey]));
        }
      });
      await contact.save();
    }

    await session.addToPath(
      node.id,
      node.type,
      responseData,
      { type: 'whatsapp_flow_response', interactiveResponse },
      0
    );

    const nextNodeId = node.next || this.getNextNodeFromEdges(flow, node.id);
    if (nextNodeId) {
      return await this.executeNode(session, flow, nextNodeId, responseData);
    }

    return { success: true, response: { type: 'whatsapp_flow_response' } };
  }

  /**
   * Evaluate condition
   */
  async evaluateCondition(session, condition) {
    try {
      const { variable, operator, value, trueNode, falseNode } = condition;
      const sessionValue = session.getVariable(variable);

      let result = false;

      switch (operator) {
        case 'equals':
          result = sessionValue == value;
          break;
        case 'not_equals':
          result = sessionValue != value;
          break;
        case 'contains':
          result = String(sessionValue).includes(String(value));
          break;
        case 'greater_than':
          result = Number(sessionValue) > Number(value);
          break;
        case 'less_than':
          result = Number(sessionValue) < Number(value);
          break;
        case 'is_empty':
          result = !sessionValue || sessionValue === '';
          break;
        case 'is_not_empty':
          result = sessionValue && sessionValue !== '';
          break;
        default:
          logger.warn(`[FlowEngine] Unknown operator: ${operator}`);
          result = false;
      }

      return result ? trueNode : falseNode;
    } catch (error) {
      logger.error(`[FlowEngine] Condition evaluation error: ${error.message}`);
      return condition.falseNode;
    }
  }

  /**
   * Replace variables in text with session data
   */
  async replaceVariables(text, session) {
    if (typeof text !== 'string') {
      return text;
    }

    let result = text;

    // Support {{variable}} format
    result = result.replace(/\{\{(\w+)\}\}/g, (match, variableName) => {
      const value = session.getVariable(variableName);
      return value !== undefined ? value : match;
    });

    // Support {variable} format (single curly braces)
    result = result.replace(/\{(\w+)\}/g, (match, variableName) => {
      const value = session.getVariable(variableName);
      return value !== undefined ? value : match;
    });

    return result;
  }

  /**
   * Validate user input
   */
  async validateInput(input, validation) {
    const { type, pattern, min, max } = validation;

    switch (type) {
      case 'email':
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input);
      case 'phone':
        return /^\+?[\d\s-()]+$/.test(input);
      case 'number':
        const num = Number(input);
        if (isNaN(num)) return false;
        if (min !== undefined && num < min) return false;
        if (max !== undefined && num > max) return false;
        return true;
      case 'regex':
        return new RegExp(pattern).test(input);
      case 'length':
        if (min !== undefined && input.length < min) return false;
        if (max !== undefined && input.length > max) return false;
        return true;
      default:
        return true;
    }
  }

  /**
   * Find selected option from buttons/list
   */
  findSelectedOption(options, message, interactiveResponse) {
    if (interactiveResponse) {
      const selectedId = interactiveResponse.button_reply?.id || interactiveResponse.list_reply?.id;
      return options.find(opt => opt.id === selectedId);
    }

    // Fallback to text matching
    return options.find(opt => 
      opt.label.toLowerCase() === message.toLowerCase() ||
      opt.id === message
    );
  }

  async getPhoneNumberId(session) {
    let phoneNumberId = null;
    if (session.conversationId) {
      const conversation = await Conversation.findById(session.conversationId);
      phoneNumberId = conversation?.phoneNumberId || null;
    }
    if (!phoneNumberId) {
      const conversation = await Conversation.findOne({
        clientId: session.clientId,
        customerPhone: session.phoneNumber,
      });
      phoneNumberId = conversation?.phoneNumberId || null;
    }
    return phoneNumberId;
  }

  /**
   * Send WhatsApp message and save to database
   */
  async sendMessage(session, message) {
    try {
      logger.info(`[FlowEngine] Sending message to ${session.phoneNumber}: "${message}"`);
      
      const phoneNumberId = await this.getPhoneNumberId(session);

      // Send WhatsApp message
      const whatsappResponse = await sendWhatsAppMessage(session.phoneNumber, message, session.clientId, { phoneNumberId });
      logger.info(`[FlowEngine] WhatsApp API response: ${JSON.stringify(whatsappResponse)}`);
      
      // Get client info and decrypted credentials
      const client = await Client.findById(session.clientId);
      const whatsappCreds = await resolveWhatsAppCredentials(client, phoneNumberId);
      logger.info(`[FlowEngine] Using phoneNumberId: ${whatsappCreds.phoneNumberId}`);
      
      // Find or create conversation
      let conversation = await Conversation.findOne({
        clientId: session.clientId,
        phoneNumberId: whatsappCreds.phoneNumberId,
        customerPhone: session.phoneNumber,
      });

      if (!conversation) {
        conversation = await Conversation.create({
          clientId: session.clientId,
          phoneNumberId: whatsappCreds.phoneNumberId,
          customerPhone: session.phoneNumber,
          lastMessagePreview: message.substring(0, 100),
          lastMessageTime: new Date(),
          unreadCount: 0,
        });
      }

      // Get flow information
      const flow = await VisualBotFlow.findById(session.flowId);

      // Save bot message to database
      const messageDoc = await Message.create({
        from: whatsappCreds.phoneNumberId,
        to: session.phoneNumber,
        content: message,
        type: 'text',
        status: 'sent',
        direction: 'outbound',
        phoneNumberId: whatsappCreds.phoneNumberId,
        clientId: session.clientId,
        conversationId: conversation._id,
        whatsappMessageId: whatsappResponse.messages?.[0]?.id,
        metadata: {
          isBotMessage: true,
          source: 'visual_bot_flow'
        },
        botFlow: {
          flowId: session.flowId,
          flowName: flow?.name,
          sessionId: session._id,
          nodeId: session.currentNode?.nodeId,
          isAutomated: true
        },
        sentAt: new Date(),
      });

      // Update conversation
      conversation.lastMessagePreview = message.substring(0, 100);
      conversation.lastMessageTime = new Date();
      conversation.lastMessageId = messageDoc._id;
      await conversation.save();

      // Emit socket events with 1 second delay
      setTimeout(async () => {
        try {
          const populatedMessage = await Message.findById(messageDoc._id)
            .populate('clientId', 'name email')
            .populate('conversationId');

          // Decrypt message before emitting
          const decryptedMessage = populatedMessage.getDecryptedData();

          emitNewMessage(conversation._id.toString(), decryptedMessage);

          const populatedConversation = await Conversation.findById(conversation._id)
            .populate('lastMessageId')
            .populate('assignedTo', 'name email');
          
          emitConversationUpdate(session.clientId.toString(), populatedConversation);
        } catch (socketError) {
          logger.error(`[FlowEngine] Socket emission error: ${socketError.message}`);
        }
      }, 1000);

      logger.info(`[FlowEngine] Bot message saved to conversation: ${conversation._id}`);
      return whatsappResponse;
    } catch (error) {
      logger.error(`[FlowEngine] Send message error: ${error.message}`);
      throw error;
    }
  }

  /**
   * Send WhatsApp interactive message and save to database
   */
  async sendInteractiveMessage(session, bodyText, interactiveType, data) {
    try {
      const phoneNumberId = await this.getPhoneNumberId(session);

      // Send WhatsApp interactive message
      let whatsappResponse;
      if (interactiveType === 'buttons') {
        whatsappResponse = await sendInteractiveButtons(
          session.phoneNumber,
          bodyText,
          data.buttons,
          session.clientId,
          { phoneNumberId }
        );
      } else if (interactiveType === 'list') {
        whatsappResponse = await sendInteractiveList(
          session.phoneNumber,
          bodyText,
          data.sections,
          data.buttonText,
          session.clientId,
          { phoneNumberId }
        );
      }

      // Get client info and decrypted credentials
      const client = await Client.findById(session.clientId);
      const whatsappCreds = await resolveWhatsAppCredentials(client, phoneNumberId);
      
      // Find or create conversation
      let conversation = await Conversation.findOne({
        clientId: session.clientId,
        phoneNumberId: whatsappCreds.phoneNumberId,
        customerPhone: session.phoneNumber,
      });

      if (!conversation) {
        conversation = await Conversation.create({
          clientId: session.clientId,
          phoneNumberId: whatsappCreds.phoneNumberId,
          customerPhone: session.phoneNumber,
          lastMessagePreview: bodyText.substring(0, 100),
          lastMessageTime: new Date(),
          unreadCount: 0,
        });
      }

      // Get flow information
      const flow = await VisualBotFlow.findById(session.flowId);

      // Save interactive message to database
      const messageDoc = await Message.create({
        from: whatsappCreds.phoneNumberId,
        to: session.phoneNumber,
        content: bodyText,
        type: 'interactive',
        status: 'sent',
        direction: 'outbound',
        phoneNumberId: whatsappCreds.phoneNumberId,
        clientId: session.clientId,
        conversationId: conversation._id,
        whatsappMessageId: whatsappResponse.messages?.[0]?.id,
        metadata: {
          isBotMessage: true,
          source: 'visual_bot_flow',
          interactiveType,
          ...data
        },
        botFlow: {
          flowId: session.flowId,
          flowName: flow?.name,
          sessionId: session._id,
          nodeId: session.currentNode?.nodeId,
          isAutomated: true
        },
        sentAt: new Date(),
      });

      // Update conversation
      conversation.lastMessagePreview = bodyText.substring(0, 100);
      conversation.lastMessageTime = new Date();
      conversation.lastMessageId = messageDoc._id;
      await conversation.save();

      // Emit socket events with 1 second delay
      setTimeout(async () => {
        try {
          const populatedMessage = await Message.findById(messageDoc._id)
            .populate('clientId', 'name email')
            .populate('conversationId');

          // Decrypt message before emitting
          const decryptedMessage = populatedMessage.getDecryptedData();

          emitNewMessage(conversation._id.toString(), decryptedMessage);

          const populatedConversation = await Conversation.findById(conversation._id)
            .populate('lastMessageId')
            .populate('assignedTo', 'name email');
          
          emitConversationUpdate(session.clientId.toString(), populatedConversation);
        } catch (socketError) {
          logger.error(`[FlowEngine] Socket emission error: ${socketError.message}`);
        }
      }, 1000);

      logger.info(`[FlowEngine] Interactive ${interactiveType} message saved to conversation: ${conversation._id}`);
      return whatsappResponse;
    } catch (error) {
      logger.error(`[FlowEngine] Send interactive message error: ${error.message}`);
      throw error;
    }
  }

  /**
   * Get next node ID from edges when node.next is not set
   */
  getNextNodeFromEdges(flow, nodeId) {
    const edges = flow.flowData.edges || [];
    const edge = edges.find(e => e.source === nodeId);
    if (edge) {
      logger.info(`[FlowEngine] Found next node from edges for ${nodeId}: ${edge.target}`);
      return edge.target;
    }
    return null;
  }

  /**
   * Get nested value from object
   */
  getNestedValue(obj, path) {
    return path.split('.').reduce((current, key) => current?.[key], obj);
  }
}

export default new FlowExecutionEngine();
