import dotenv from 'dotenv';
import connectDB from '../config/database.js';
import { ensureIndiaRates } from '../services/walletService.js';

dotenv.config();

const seedWalletRates = async () => {
  try {
    await connectDB();
    await ensureIndiaRates();
    console.log('India wallet billing rates seeded successfully');
    process.exit(0);
  } catch (error) {
    console.error('Seed wallet rates failed:', error);
    process.exit(1);
  }
};

seedWalletRates();
