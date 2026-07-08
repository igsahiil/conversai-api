import mongoose from 'mongoose';
import VisualBotFlow from '../models/VisualBotFlow.js';
import logger from '../utils/logger.js';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Migration script to fix input nodes in existing flows
 * This script re-saves all flows to trigger the pre-save hook
 * which will properly set the 'next' property for input nodes
 */
async function fixFlowInputNodes() {
  try {
    // Connect to MongoDB
    await mongoose.connect(process.env.MONGODB_URI);
    logger.info('Connected to MongoDB');

    // Find all flows
    const flows = await VisualBotFlow.find({});
    logger.info(`Found ${flows.length} flows to process`);

    let fixedCount = 0;
    let errorCount = 0;

    for (const flow of flows) {
      try {
        // Check if flow has input nodes
        const nodes = flow.flowData.nodes;
        let hasInputNodes = false;
        
        if (nodes instanceof Map) {
          for (const [nodeId, node] of nodes.entries()) {
            if (node.type === 'input') {
              hasInputNodes = true;
              logger.info(`Flow "${flow.name}" (${flow._id}) has input node: ${nodeId}`);
              break;
            }
          }
        }

        if (hasInputNodes) {
          // Re-save the flow to trigger pre-save hook
          await flow.save();
          fixedCount++;
          logger.info(`✅ Fixed flow: ${flow.name} (${flow._id})`);
        } else {
          logger.info(`⏭️  Skipped flow (no input nodes): ${flow.name} (${flow._id})`);
        }
      } catch (error) {
        errorCount++;
        logger.error(`❌ Error processing flow ${flow._id}: ${error.message}`);
      }
    }

    logger.info(`\n=== Migration Complete ===`);
    logger.info(`Total flows: ${flows.length}`);
    logger.info(`Fixed: ${fixedCount}`);
    logger.info(`Errors: ${errorCount}`);
    logger.info(`Skipped: ${flows.length - fixedCount - errorCount}`);

    // Disconnect
    await mongoose.disconnect();
    logger.info('Disconnected from MongoDB');
    process.exit(0);
  } catch (error) {
    logger.error(`Migration failed: ${error.message}`);
    logger.error(error.stack);
    process.exit(1);
  }
}

// Run the migration
fixFlowInputNodes();
