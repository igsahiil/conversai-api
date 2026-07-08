import dotenv from 'dotenv';
import mongoose from 'mongoose';
import connectDB from '../config/database.js';
import User from '../models/User.js';
import Client from '../models/Client.js';

dotenv.config();

const main = async () => {
  await connectDB();

  const userIdStr = "6a460087df6ea53a978b9b46";
  const newPhone = "+918980833877";

  const user = await User.findById(userIdStr);
  if (user) {
    user.phoneNumber = newPhone;
    await user.save();
    console.log(`Updated User phoneNumber to: ${newPhone}`);
  } else {
    console.log(`User with ID ${userIdStr} not found.`);
  }

  const client = await Client.findOne({ userId: userIdStr });
  if (client) {
    client.phone = newPhone;
    await client.save();
    console.log(`Updated Client phone to: ${newPhone}`);
  } else {
    console.log(`Client for userId ${userIdStr} not found.`);
  }

  await mongoose.connection.close();
};

main().catch(async (error) => {
  console.error(error);
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
});
