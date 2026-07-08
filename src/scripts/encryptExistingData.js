import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Client from '../models/Client.js';
import User from '../models/User.js';
import Contact from '../models/Contact.js';
import logger from '../utils/logger.js';

dotenv.config();

/**
 * Migration script to encrypt existing unencrypted data
 * Run this once after implementing encryption
 */
const encryptExistingData = async () => {
  try {
    // Connect to MongoDB
    await mongoose.connect(process.env.MONGO_URI);
    logger.info('Connected to MongoDB');

    let totalUpdated = 0;
    let errors = 0;

    // Encrypt Client WhatsApp tokens
    logger.info('\n=== Encrypting Client WhatsApp Tokens ===');
    const clients = await Client.find({
      'whatsappConfig.accessToken': { $exists: true, $ne: null }
    });

    logger.info(`Found ${clients.length} clients with WhatsApp tokens`);

    for (const client of clients) {
      try {
        // Check if already encrypted
        if (client.whatsappConfig.accessToken && 
            !client.whatsappConfig.accessToken.startsWith('U2FsdGVkX1')) {
          // Force encryption by marking as modified
          client.markModified('whatsappConfig.accessToken');
          if (client.whatsappConfig.webhookVerifyToken) {
            client.markModified('whatsappConfig.webhookVerifyToken');
          }
          await client.save();
          logger.info(`Encrypted WhatsApp tokens for client ${client._id}`);
          totalUpdated++;
        }
      } catch (error) {
        logger.error(`Error encrypting client ${client._id}: ${error.message}`);
        errors++;
      }
    }

    // Encrypt User tokens
    logger.info('\n=== Encrypting User Tokens ===');
    const users = await User.find({
      $or: [
        { refreshToken: { $exists: true, $ne: null } },
        { resetPasswordToken: { $exists: true, $ne: null } },
        { phoneVerificationOTP: { $exists: true, $ne: null } }
      ]
    }).select('+refreshToken +phoneVerificationOTP');

    logger.info(`Found ${users.length} users with tokens`);

    for (const user of users) {
      try {
        let needsSave = false;

        if (user.refreshToken && !user.refreshToken.startsWith('U2FsdGVkX1')) {
          user.markModified('refreshToken');
          needsSave = true;
        }

        if (user.resetPasswordToken && !user.resetPasswordToken.startsWith('U2FsdGVkX1')) {
          user.markModified('resetPasswordToken');
          needsSave = true;
        }

        if (user.phoneVerificationOTP && !user.phoneVerificationOTP.startsWith('U2FsdGVkX1')) {
          user.markModified('phoneVerificationOTP');
          needsSave = true;
        }

        if (needsSave) {
          await user.save();
          logger.info(`Encrypted tokens for user ${user._id}`);
          totalUpdated++;
        }
      } catch (error) {
        logger.error(`Error encrypting user ${user._id}: ${error.message}`);
        errors++;
      }
    }

    // Encrypt Contact PII
    logger.info('\n=== Encrypting Contact PII ===');
    const contacts = await Contact.find({
      $or: [
        { phoneNumber: { $exists: true, $ne: null } },
        { email: { $exists: true, $ne: null } }
      ]
    });

    logger.info(`Found ${contacts.length} contacts to encrypt`);

    for (const contact of contacts) {
      try {
        let needsSave = false;

        if (contact.phoneNumber && !contact.phoneNumber.startsWith('U2FsdGVkX1')) {
          contact.markModified('phoneNumber');
          needsSave = true;
        }

        if (contact.email && !contact.email.startsWith('U2FsdGVkX1')) {
          contact.markModified('email');
          needsSave = true;
        }

        if (contact.metadata) {
          if (contact.metadata.address && !contact.metadata.address.startsWith('U2FsdGVkX1')) {
            contact.markModified('metadata.address');
            needsSave = true;
          }
          if (contact.metadata.city && !contact.metadata.city.startsWith('U2FsdGVkX1')) {
            contact.markModified('metadata.city');
            needsSave = true;
          }
          if (contact.metadata.company && !contact.metadata.company.startsWith('U2FsdGVkX1')) {
            contact.markModified('metadata.company');
            needsSave = true;
          }
          if (contact.metadata.jobTitle && !contact.metadata.jobTitle.startsWith('U2FsdGVkX1')) {
            contact.markModified('metadata.jobTitle');
            needsSave = true;
          }
        }

        if (needsSave) {
          await contact.save();
          logger.info(`Encrypted PII for contact ${contact._id}`);
          totalUpdated++;
        }
      } catch (error) {
        logger.error(`Error encrypting contact ${contact._id}: ${error.message}`);
        errors++;
      }
    }

    // Summary
    logger.info('\n=== Migration Summary ===');
    logger.info(`Total records updated: ${totalUpdated}`);
    logger.info(`Errors: ${errors}`);
    logger.info('=========================\n');

    // Disconnect
    await mongoose.disconnect();
    logger.info('Disconnected from MongoDB');
    
    process.exit(0);
  } catch (error) {
    logger.error(`Migration error: ${error.message}`);
    process.exit(1);
  }
};

// Run migration
encryptExistingData();
