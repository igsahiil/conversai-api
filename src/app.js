import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

// Load env vars
dotenv.config();

// Import middleware
import errorHandler from './middleware/errorHandler.js';
import { apiLimiter } from './middleware/rateLimiter.js';
import logger from './utils/logger.js';

// Import routes
import authRoutes from './routes/authRoutes.js';
import clientRoutes from './routes/clientRoutes.js';
import templateRoutes from './routes/templateRoutes.js';
import whatsappRoutes from './routes/whatsappRoutes.js';
import chatRoutes from './routes/chatRoutes.js';
import webhookRoutes from './routes/webhookRoutes.js';
import contactRoutes from './routes/contactRoutes.js';
import groupRoutes from './routes/groupRoutes.js';
import channelRoutes from './routes/channelRoutes.js';
import campaignRoutes from './routes/campaignRoutes.js';
import onboardingRoutes from './routes/onboardingRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import otpRoutes from './routes/otpRoutes.js';
import whatsappNumberRoutes from './routes/whatsappNumberRoutes.js';
import subscriptionRoutes from './routes/subscriptionRoutes.js';
import wabaRoutes from './routes/wabaRoutes.js';
import settingsRoutes from './routes/settingsRoutes.js';
import debugRoutes from './routes/debugRoutes.js';
import visualFlowRoutes from './routes/visualFlowRoutes.js';
import flowTemplateRoutes from './routes/flowTemplateRoutes.js';
import encryptionRoutes from './routes/encryptionRoutes.js';
import planRoutes from './routes/planRoutes.js';
import profileRoutes from './routes/profileRoutes.js';
import conversationTagRoutes from './routes/conversationTagRoutes.js';
import apiKeyRoutes from './routes/apiKeyRoutes.js';
import teamRoutes from './routes/teamRoutes.js'
import mediaRoutes from './routes/mediaRoutes.js';
import waGroupRoutes from './routes/waGroupRoutes.js';
import odooIntegrationRoutes from './routes/odooIntegrationRoutes.js';
import whatsappFlowRoutes from './routes/whatsappFlowRoutes.js';
import walletRoutes from './routes/walletRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import systemAdminRoutes from './routes/systemAdminRoutes.js';
import supportRoutes from './routes/supportRoutes.js';
import publicContactRoutes from './routes/publicContactRoutes.js';
import paymentWebhookRoutes from './routes/paymentWebhookRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import aiRoutes from './routes/aiRoutes.js';
import addonRoutes from './routes/addonRoutes.js';
import callRoutes from './routes/callRoutes.js';
import countryRoutes from './routes/countryRoutes.js';
import currencyRoutes from './routes/currencyRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Trust proxy - required when behind reverse proxy (nginx, cloudflare, etc.)
// This allows rate limiter to correctly identify users by IP
app.set('trust proxy', 1);

// Security middleware
app.use(helmet({
  crossOriginResourcePolicy: false,
  crossOriginOpenerPolicy: false,
}));

// CORS - Allow multiple origins
const allowedOrigins = [
  'http://localhost:3000',
  'https://conversai-onboard.imaker.in',
  'https://downloadable-earrings-required-underlying.trycloudflare.com',
  process.env.FRONTEND_URL,
].filter(Boolean);

app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (like mobile apps or curl requests)
      if (!origin) return callback(null, true);
      
      if (allowedOrigins.indexOf(origin) !== -1) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type', 
      'Authorization', 
      'ngrok-skip-browser-warning',
      'X-Requested-With',
      'X-Refresh-Token',
      'Accept',
    ],
    exposedHeaders: ['Content-Length', 'X-JSON'],
  })
);

// Body parser
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Cookie parser
app.use(cookieParser());

// Compression
app.use(compression());

// Logging
if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
} else {
  app.use(
    morgan('combined', {
      stream: {
        write: (message) => logger.info(message.trim()),
      },
    })
  );
}

app.use('/uploads', express.static('public/uploads', {
  setHeaders: (res, filePath) => {
    if (/\.(mp4|webm|mov|3gp)$/i.test(filePath)) {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.removeHeader('Cross-Origin-Opener-Policy');
    res.removeHeader('X-Frame-Options');
  }
}));

app.use('/media', express.static('public/media', {
  setHeaders: (res, filePath) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  }
}));
// Rate limiting
app.use('/api', apiLimiter);

// Health check
app.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Server is running',
    timestamp: new Date().toISOString(),
  });
});

// API routes
const API_VERSION = process.env.API_VERSION || 'v1';

app.use(`/api/${API_VERSION}/auth`, authRoutes);
app.use(`/api/${API_VERSION}/clients`, clientRoutes);
app.use(`/api/${API_VERSION}/templates`, templateRoutes);
app.use(`/api/${API_VERSION}/whatsapp`, whatsappRoutes);
app.use(`/api/${API_VERSION}/whatsapp-numbers`, whatsappNumberRoutes);
app.use(`/api/${API_VERSION}/chat`, chatRoutes);
app.use(`/api/${API_VERSION}/webhook`, webhookRoutes);
app.use(`/api/${API_VERSION}/contacts`, contactRoutes);
app.use(`/api/${API_VERSION}/groups`, groupRoutes);
app.use(`/api/${API_VERSION}/channels`, channelRoutes);
app.use(`/api/${API_VERSION}/campaigns`, campaignRoutes);
app.use(`/api/${API_VERSION}/onboarding`, onboardingRoutes);
app.use(`/api/${API_VERSION}/team`, teamRoutes);
app.use(`/api/${API_VERSION}/otp`, otpRoutes);
app.use(`/api/${API_VERSION}/subscriptions`, subscriptionRoutes);
app.use(`/api/${API_VERSION}/waba`, wabaRoutes);
app.use(`/api/${API_VERSION}/settings`, settingsRoutes);
app.use(`/api/${API_VERSION}/debug`, debugRoutes);
app.use(`/api/${API_VERSION}/visual-flows`, visualFlowRoutes);
app.use(`/api/${API_VERSION}/flow-templates`, flowTemplateRoutes);
app.use(`/api/${API_VERSION}/encryption`, encryptionRoutes);
app.use(`/api/${API_VERSION}/plans`, planRoutes);
app.use(`/api/${API_VERSION}/profile`, profileRoutes);
app.use(`/api/${API_VERSION}/tags`, conversationTagRoutes);
app.use(`/api/${API_VERSION}/api-keys`, apiKeyRoutes);
app.use(`/api/${API_VERSION}/uploads`, uploadRoutes);
app.use(`/api/${API_VERSION}/media`, mediaRoutes);
app.use(`/api/${API_VERSION}/wa-groups`, waGroupRoutes);
app.use(`/api/${API_VERSION}/integrations/odoo`, odooIntegrationRoutes);
app.use(`/api/${API_VERSION}/whatsapp-flows`, whatsappFlowRoutes);
app.use(`/api/${API_VERSION}/wallet`, walletRoutes);
app.use(`/api/${API_VERSION}/notifications`, notificationRoutes);
app.use(`/api/${API_VERSION}/support`, supportRoutes);
app.use(`/api/${API_VERSION}/public-contact`, publicContactRoutes);
app.use(`/api/${API_VERSION}/system-admin`, systemAdminRoutes);
app.use(`/api/${API_VERSION}/payment-webhooks`, paymentWebhookRoutes);
app.use(`/api/${API_VERSION}/dashboard`, dashboardRoutes);
app.use(`/api/${API_VERSION}/ai`, aiRoutes);
app.use(`/api/${API_VERSION}/addons`, addonRoutes);
app.use(`/api/${API_VERSION}/calls`, callRoutes);
app.use(`/api/${API_VERSION}/countries`, countryRoutes);
app.use(`/api/${API_VERSION}/currencies`, currencyRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found',
  });
});

// Error handler (must be last)
app.use(errorHandler);

export default app;
