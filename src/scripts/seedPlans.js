import dotenv from 'dotenv';
import mongoose from 'mongoose';
import connectDB from '../config/database.js';
import paymentConfig from '../config/payment.js';
import Plan from '../models/Plan.js';
import defaultPlans from '../seeders/defaultPlans.js';

dotenv.config();

const seedPlans = async () => {
  await connectDB();

  const operations = defaultPlans.map((plan) => ({
    updateOne: {
      filter: { name: plan.name },
      update: { $set: plan },
      upsert: true,
    },
  }));

  const result = await Plan.bulkWrite(operations, { ordered: false });

  console.log('Plan seeding complete');
  console.log(`Inserted: ${result.upsertedCount || 0}`);
  console.log(`Updated: ${result.modifiedCount || 0}`);
  console.log(`Matched: ${result.matchedCount || 0}`);
  console.log(`Payment provider: ${paymentConfig.provider}`);
  console.log(`Default currency: ${paymentConfig.defaultCurrency}`);
  console.log(`Razorpay key ID configured: ${process.env.RAZORPAY_KEY_ID ? 'yes' : 'no'}`);
  console.log(`Razorpay key secret configured: ${process.env.RAZORPAY_KEY_SECRET ? 'yes' : 'no'}`);
};

seedPlans()
  .then(async () => {
    await mongoose.connection.close();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(`Plan seeding failed: ${error.message}`);
    await mongoose.connection.close();
    process.exit(1);
  });
