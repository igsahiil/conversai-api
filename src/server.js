import dotenv from 'dotenv';
import http from 'http';
import app from './app.js';
import connectDB from './config/database.js';
import logger from './utils/logger.js';
import { initializeSocket } from './services/socketService.js';
import { runAutoRenewal } from './services/paymentGatewayService.js';

// Load env vars
dotenv.config();

// Connect to database
connectDB();

const PORT = process.env.PORT || 8000;

// Create HTTP server
const server = http.createServer(app);

// Initialize Socket.IO
initializeSocket(server);

server.listen(PORT, () => {
  logger.info(`Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  console.log(`📚 API Documentation: http://localhost:${PORT}/api/v1`);
  console.log(`💚 Health Check: http://localhost:${PORT}/health`);
  console.log(`🔌 WebSocket ready on ws://localhost:${PORT}`);
});

if (process.env.BILLING_AUTO_RENEWAL_ENABLED !== 'false') {
  const intervalMs = Number(process.env.BILLING_AUTO_RENEWAL_INTERVAL_MS || 60 * 60 * 1000);
  setInterval(async () => {
    try {
      const results = await runAutoRenewal();
      if (results.length > 0) {
        logger.info(`Billing auto-renewal processed ${results.length} subscription(s)`);
      }
    } catch (error) {
      logger.error(`Billing auto-renewal job failed: ${error.message}`);
    }
  }, intervalMs);
}

// Handle unhandled promise rejections
process.on('unhandledRejection', (err) => {
  logger.error(`Unhandled Rejection: ${err.message}`);
  console.log('❌ Unhandled Rejection! Shutting down...');
  server.close(() => {
    process.exit(1);
  });
});

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  logger.error(`Uncaught Exception: ${err.message}`);
  console.log('❌ Uncaught Exception! Shutting down...');
  process.exit(1);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  logger.info('SIGTERM received. Shutting down gracefully');
  server.close(() => {
    logger.info('Process terminated');
  });
});

export default server;
