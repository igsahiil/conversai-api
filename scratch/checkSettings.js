import dotenv from 'dotenv';
import mongoose from 'mongoose';
import connectDB from '../src/config/database.js';
import Settings from '../src/models/Settings.js';

dotenv.config();

const main = async () => {
  await connectDB();
  const settings = await Settings.find({}).populate('userId', 'name role email');
  console.log(`Total settings: ${settings.length}`);
  
  const grouped = {};
  for (const s of settings) {
    const userKey = s.userId ? `${s.userId.role || 'user'}:${s.userId.email || s.userId._id}` : 'global';
    if (!grouped[userKey]) grouped[userKey] = [];
    grouped[userKey].push(`${s.category}.${s.key} = ${s.value} (dataType: ${s.dataType})`);
  }
  
  console.log(JSON.stringify(grouped, null, 2));
  await mongoose.connection.close();
};

main().catch(async (error) => {
  console.error(error);
  await mongoose.connection.close();
});
