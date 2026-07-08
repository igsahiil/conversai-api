import dotenv from 'dotenv';
import connectDB from '../config/database.js';
import Country from '../models/Country.js';
import buildCountrySeedData from '../seeders/countries.js';

dotenv.config();

const seedCountries = async () => {
  await connectDB();

  const countries = buildCountrySeedData();
  const operations = countries.map((country) => ({
    updateOne: {
      filter: { iso2: country.iso2 },
      update: {
        $set: {
          name: country.name,
          flagIso: country.flagIso,
          callingCode: country.callingCode,
          minLength: country.minLength,
          maxLength: country.maxLength,
          placeholder: country.placeholder,
          nationalFormat: country.nationalFormat,
          sortOrder: country.sortOrder,
        },
        $setOnInsert: {
          isActive: country.isActive,
        },
      },
      upsert: true,
    },
  }));

  await Country.bulkWrite(operations);
  await Country.updateOne({ iso2: 'IN' }, { $set: { isActive: true } });

  const total = await Country.countDocuments();
  const active = await Country.countDocuments({ isActive: true });
  console.log(`Seeded ${countries.length} countries. Database has ${total} countries, ${active} active.`);
  process.exit(0);
};

seedCountries().catch((error) => {
  console.error('Country seed failed:', error);
  process.exit(1);
});
