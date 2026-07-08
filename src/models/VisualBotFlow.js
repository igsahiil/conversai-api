import mongoose from 'mongoose';

const visualBotFlowSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    version: {
      type: Number,
      default: 1,
    },
    status: {
      type: String,
      enum: ['draft', 'published', 'archived'],
      default: 'draft',
      index: true,
    },
    // Visual flow structure
    flowData: {
      startNode: {
        type: String,
        required: true,
      },
      nodes: {
        type: Map,
        of: {
          id: String,
          type: {
            type: String,
            enum: ['message', 'input', 'condition', 'webhook', 'delay', 'buttons', 'list', 'media', 'assign_agent', 'whatsapp_flow', 'ai_reply', 'ai_classify', 'ai_extract', 'human_handoff', 'end'],
          },
          position: {
            x: Number,
            y: Number,
          },
          data: mongoose.Schema.Types.Mixed,
          next: String, // Default next node
          connections: [String], // Multiple connections for conditions
        },
      },
      edges: [{
        id: String,
        source: String,
        target: String,
        label: String,
        condition: mongoose.Schema.Types.Mixed,
      }],
    },
    // Trigger configuration
    trigger: {
      type: {
        type: String,
        enum: ['keyword', 'all_messages', 'specific_message', 'button_click', 'webhook'],
        required: true,
      },
      keywords: [String],
      pattern: String,
      phoneNumberIds: [String],
    },
    // Settings
    settings: {
      isActive: {
        type: Boolean,
        default: false,
      },
      priority: {
        type: Number,
        default: 0,
      },
      sessionTimeout: {
        type: Number,
        default: 30, // minutes
      },
      allowRestart: {
        type: Boolean,
        default: true,
      },
      fallbackMessage: String,
      errorMessage: String,
    },
    // Analytics
    analytics: {
      totalExecutions: {
        type: Number,
        default: 0,
      },
      completedExecutions: {
        type: Number,
        default: 0,
      },
      abandonedExecutions: {
        type: Number,
        default: 0,
      },
      averageCompletionTime: {
        type: Number,
        default: 0,
      },
      lastExecuted: Date,
    },
    // Metadata
    metadata: {
      createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
      },
      lastModifiedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
      publishedAt: Date,
      publishedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
      tags: [String],
      category: String,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
visualBotFlowSchema.index({ clientId: 1, status: 1 });
visualBotFlowSchema.index({ 'trigger.type': 1, 'trigger.keywords': 1 });
visualBotFlowSchema.index({ 'settings.isActive': 1 });

// Pre-save hook to automatically fix flow structure
visualBotFlowSchema.pre('save', function() {
  if (this.isModified('flowData') || this.isNew) {
    try {
      const nodes = this.flowData.nodes;
      const edges = this.flowData.edges || [];
      
      // Remove invalid edges that reference "start" node
      this.flowData.edges = edges.filter(edge => edge.source !== 'start');
      
      // Build a map of node connections from edges
      const nodeConnections = new Map();
      this.flowData.edges.forEach(edge => {
        if (!nodeConnections.has(edge.source)) {
          nodeConnections.set(edge.source, []);
        }
        nodeConnections.get(edge.source).push(edge.target);
      });
      
      // Add next property to nodes based on edges
      if (nodes instanceof Map) {
        let modified = false;
        nodes.forEach((node, nodeId) => {
          // Skip if node already has next or is button/list type (handled by options)
          // Input nodes SHOULD get next property from edges
          if (!node.next && !['buttons', 'list'].includes(node.type)) {
            const connections = nodeConnections.get(nodeId);
            if (connections && connections.length > 0) {
              node.next = connections[0]; // Use first connection as default next
              nodes.set(nodeId, { ...node, next: connections[0] });
              modified = true;
            }
          }
        });
        // Mark as modified so Mongoose persists the changes
        if (modified) {
          this.markModified('flowData.nodes');
        }
      }
    } catch (error) {
      console.error('Error auto-fixing flow structure:', error);
    }
  }
});

// Methods
visualBotFlowSchema.methods.publish = function () {
  this.status = 'published';
  this.metadata.publishedAt = new Date();
  return this.save();
};

visualBotFlowSchema.methods.archive = function () {
  this.status = 'archived';
  return this.save();
};

visualBotFlowSchema.methods.incrementExecutions = function () {
  this.analytics.totalExecutions += 1;
  this.analytics.lastExecuted = new Date();
  return this.save();
};

visualBotFlowSchema.methods.createVersion = async function () {
  const newVersion = this.toObject();
  delete newVersion._id;
  newVersion.version = this.version + 1;
  newVersion.status = 'draft';
  newVersion.settings.isActive = false;
  
  const VisualBotFlow = mongoose.model('VisualBotFlow');
  return await VisualBotFlow.create(newVersion);
};

const VisualBotFlow = mongoose.model('VisualBotFlow', visualBotFlowSchema);

export default VisualBotFlow;
