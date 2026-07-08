import dotenv from 'dotenv';
import mongoose from 'mongoose';
import logger from '../utils/logger.js';
import Conversation from '../models/Conversation.js';
import Contact from '../models/Contact.js';
import Template from '../models/Template.js';

dotenv.config();

const dropIndexIfExists = async (collection, indexName) => {
  const indexes = await collection.indexes();
  if (!indexes.some((index) => index.name === indexName)) {
    logger.info(`Index ${indexName} not found on ${collection.collectionName}`);
    return false;
  }

  await collection.dropIndex(indexName);
  logger.info(`Dropped index ${indexName} on ${collection.collectionName}`);
  return true;
};

const ensureIndexes = async () => {
  await dropIndexIfExists(Conversation.collection, 'clientId_1_customerPhone_1');
  await dropIndexIfExists(Contact.collection, 'clientId_1_phoneNumber_1');
  await dropIndexIfExists(Contact.collection, 'clientId_1_phoneNumberHash_1');
  await dropIndexIfExists(Template.collection, 'name_1_clientId_1');
  await dropIndexIfExists(Template.collection, 'clientId_1_name_1');

  await Conversation.collection.createIndex(
    { clientId: 1, phoneNumberId: 1, customerPhone: 1 },
    { unique: true, name: 'clientId_1_phoneNumberId_1_customerPhone_1' }
  );

  await Contact.collection.createIndex(
    { clientId: 1, phoneNumberId: 1, phoneNumberHash: 1 },
    {
      unique: true,
      name: 'clientId_1_phoneNumberId_1_phoneNumberHash_1',
      partialFilterExpression: { phoneNumberId: { $type: 'string' } },
    }
  );

  await Contact.collection.createIndex(
    { clientId: 1, phoneNumberHash: 1 },
    { name: 'clientId_1_phoneNumberHash_1' }
  );

  await Template.collection.createIndex(
    { clientId: 1, whatsappBusinessAccountId: 1, name: 1, language: 1 },
    {
      unique: true,
      name: 'clientId_1_whatsappBusinessAccountId_1_name_1_language_1',
      partialFilterExpression: { whatsappBusinessAccountId: { $type: 'string' } },
    }
  );

  await Template.collection.createIndex(
    { clientId: 1, name: 1, language: 1 },
    { name: 'clientId_1_name_1_language_1' }
  );
};

const main = async () => {
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    throw new Error('MONGODB_URI or MONGO_URI is required');
  }

  await mongoose.connect(mongoUri);
  logger.info('Connected to MongoDB');

  await ensureIndexes();

  logger.info('Multi-number indexes are ready');
  await mongoose.disconnect();
};

main().catch(async (error) => {
  logger.error(`Fix multi-number indexes failed: ${error.message}`);
  try {
    await mongoose.disconnect();
  } catch {
    // ignore disconnect errors
  }
  process.exit(1);
});
