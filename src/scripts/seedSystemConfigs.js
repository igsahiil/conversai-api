import dotenv from 'dotenv';
import mongoose from 'mongoose';
import connectDB from '../config/database.js';
import Settings from '../models/Settings.js';

dotenv.config();

const seedSystemConfigs = async () => {
  try {
    await connectDB();

    const config = {
      userId: null, // Global config
      category: 'system',
      key: 'WALLET_SYSTEM_ENABLED',
      value: 'true',
      dataType: 'boolean',
      description: 'Enable or disable the wallet system globally for charging messages. If disabled, messages are sent directly without balance checks.',
      isEditable: true,
      isRequired: true,
      defaultValue: 'true',
    };

    await Settings.findOneAndUpdate(
      { userId: null, category: config.category, key: config.key },
      config,
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    console.log('Global system configurations seeded successfully.');
    await mongoose.connection.close();
  } catch (error) {
    console.error('Seed system configurations failed:', error);
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close();
    }
    process.exit(1);
  }
};

seedSystemConfigs();
