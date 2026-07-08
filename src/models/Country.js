import mongoose from 'mongoose';

const countrySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    iso2: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      unique: true,
      index: true,
    },
    flagIso: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    callingCode: {
      type: String,
      required: true,
      trim: true,
    },
    minLength: {
      type: Number,
      default: null,
    },
    maxLength: {
      type: Number,
      required: true,
      min: 1,
      max: 15,
    },
    placeholder: {
      type: String,
      default: '',
      trim: true,
    },
    nationalFormat: {
      type: String,
      default: '',
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: false,
      index: true,
    },
    sortOrder: {
      type: Number,
      default: 0,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

countrySchema.index({ name: 'text', iso2: 'text', callingCode: 'text' });
countrySchema.index({ isActive: 1, name: 1 });

const Country = mongoose.model('Country', countrySchema);

export default Country;
