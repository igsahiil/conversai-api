import mongoose from 'mongoose';
import FlowSession from '../models/FlowSession.js';
import logger from '../utils/logger.js';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Script to abandon all active flow sessions
 * This forces users to restart flows with the fixed structure
 */
async function abandonActiveSessions() {
  try {
    // Connect to MongoDB
    await mongoose.connect(process.env.MONGODB_URI);
    logger.info('Connected to MongoDB');

    // Find all active sessions
    const activeSessions = await FlowSession.find({ status: 'active' });
    logger.info(`Found ${activeSessions.length} active sessions`);

    let abandonedCount = 0;

    for (const session of activeSessions) {
      try {
        await session.abandon();
        abandonedCount++;
        logger.info(`✅ Abandoned session: ${session._id} (Flow: ${session.flowId}, Phone: ${session.phoneNumber})`);
      } catch (error) {
        logger.error(`❌ Error abandoning session ${session._id}: ${error.message}`);
      }
    }

    logger.info(`\n=== Complete ===`);
    logger.info(`Total active sessions: ${activeSessions.length}`);
    logger.info(`Abandoned: ${abandonedCount}`);

    // Disconnect
    await mongoose.disconnect();
    logger.info('Disconnected from MongoDB');
    process.exit(0);
  } catch (error) {
    logger.error(`Script failed: ${error.message}`);
    logger.error(error.stack);
    process.exit(1);
  }
}

// Run the script
abandonActiveSessions();
