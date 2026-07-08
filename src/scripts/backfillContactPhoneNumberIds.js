import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Contact from '../models/Contact.js';
import Conversation from '../models/Conversation.js';
import Client from '../models/Client.js';

dotenv.config();

const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;

if (!mongoUri) {
  throw new Error('MONGODB_URI or MONGO_URI is required');
}

const run = async () => {
  await mongoose.connect(mongoUri);

  const contacts = await Contact.find({
    $or: [{ phoneNumberId: { $exists: false } }, { phoneNumberId: null }],
  });

  let updated = 0;
  let skipped = 0;

  for (const contact of contacts) {
    const conversation = await Conversation.findOne({
      clientId: contact.clientId,
      contactId: contact._id,
      phoneNumberId: { $exists: true, $ne: null },
    }).sort({ lastMessageTime: -1 });

    let phoneNumberId = conversation?.phoneNumberId || null;

    if (!phoneNumberId) {
      const client = await Client.findById(contact.clientId).select('whatsappConfig.phoneNumberId');
      phoneNumberId = client?.whatsappConfig?.phoneNumberId || null;
    }

    if (!phoneNumberId) {
      skipped += 1;
      continue;
    }

    contact.phoneNumberId = phoneNumberId;
    await contact.save();
    updated += 1;
  }

  console.log(`Backfill complete. Updated: ${updated}. Skipped: ${skipped}.`);
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exit(1);
});
