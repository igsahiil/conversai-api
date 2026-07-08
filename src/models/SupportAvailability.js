import mongoose from 'mongoose';

const supportAvailabilitySchema = new mongoose.Schema(
  {
    scope: {
      type: String,
      enum: ['global', 'client'],
      required: true,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      default: null,
      index: true,
    },
    enabled: { type: Boolean, default: true },
    message: {
      type: String,
      trim: true,
      maxlength: 500,
      default: 'Agent support is currently unavailable. Please check the help articles or try again later.',
    },
  },
  { timestamps: true }
);

supportAvailabilitySchema.index(
  { scope: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { scope: 'client' } }
);
supportAvailabilitySchema.index(
  { scope: 1 },
  { unique: true, partialFilterExpression: { scope: 'global' } }
);

export default mongoose.model('SupportAvailability', supportAvailabilitySchema);
