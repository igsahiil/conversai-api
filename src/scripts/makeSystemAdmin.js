import dotenv from 'dotenv';
import mongoose from 'mongoose';
import connectDB from '../config/database.js';
import User from '../models/User.js';

dotenv.config();

const identifier = process.argv[2];

if (!identifier) {
  console.error('Usage: npm run make:system-admin -- <phone-or-email>');
  process.exit(1);
}

const main = async () => {
  await connectDB();

  const query = identifier.includes('@')
    ? { email: identifier.toLowerCase() }
    : { phoneNumber: identifier };

  const user = await User.findOne(query);

  if (!user) {
    console.error(`User not found for: ${identifier}`);
    await mongoose.connection.close();
    process.exit(1);
  }

  user.role = 'super-admin';
  user.status = 'active';
  await user.save();

  console.log(`Updated ${user.name || user.phoneNumber} (${user.phoneNumber}) to super-admin.`);
  await mongoose.connection.close();
};

main().catch(async (error) => {
  console.error(error);
  await mongoose.connection.close();
  process.exit(1);
});
