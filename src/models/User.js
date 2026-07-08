import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import encryptionService from '../utils/encryption.js';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Please provide a name'],
      trim: true,
      maxlength: [50, 'Name cannot be more than 50 characters'],
    },
    email: {
      type: String,
      required: [false, 'Please provide an email'],
      lowercase: true,
      trim: true,
      match: [
        /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/,
        'Please provide a valid email',
      ],
    },
    phoneNumber: {
      type: String,
      required: [true, 'Please provide a phone number'],
      unique: true,
      trim: true,
    },
    password: {
      type: String,
      required: [true, 'Please provide a password'],
      minlength: [6, 'Password must be at least 6 characters'],
      select: false,
    },
    role: {
      type: String,
      enum: ['super-admin', 'client', 'admin', 'team-member'],
      default: 'admin',
    },
    status: {
      type: String,
      enum: ['active', 'suspended', 'pending'],
      default: 'active',
    },
    avatar: {
      type: String,
      default: null,
    },
    googleId: {
      type: String,
      default: null,
      index: true,
    },
    authProvider: {
      type: String,
      enum: ['local', 'google'],
      default: 'local',
    },
    googleAccount: {
      email: String,
      name: String,
      picture: String,
      connectedAt: Date,
    },
    security: {
      requireGoogleSignIn: {
        type: Boolean,
        default: false,
      },
      allowedProviders: {
        type: [String],
        enum: ['password', 'google'],
        default: ['password'],
      },
      totpEnabled: {
        type: Boolean,
        default: false,
      },
      totpSecret: {
        type: String,
        default: null,
        select: false,
      },
      backupCodes: [
        {
          codeHash: String,
          usedAt: Date,
          createdAt: {
            type: Date,
            default: Date.now,
          },
        },
      ],
      updatedAt: Date,
    },
    preferences: {
      emailNotifications: { type: Boolean, default: true },
      pushNotifications: { type: Boolean, default: true },
      smsNotifications: { type: Boolean, default: false },
      marketingEmails: { type: Boolean, default: false },
      theme: { type: String, default: 'light' },
      displayCurrency: {
        type: String,
        default: 'INR',
        uppercase: true,
        match: [/^[A-Z]{3}$/, 'Display currency must be a 3-letter ISO code'],
      },
    },
    lastLogin: {
      type: Date,
      default: null,
    },
    refreshToken: {
      type: String,
      select: false,
    },
    resetPasswordToken: String,
    resetPasswordExpire: Date,
    // Onboarding tracking
    onboardingCompleted: {
      type: Boolean,
      default: false,
    },
    onboardingStep: {
      type: Number,
      default: 0,
      min: 0,
      max: 6,
    },
    onboardingData: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    whatsappConfig: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    // Phone verification
    phoneVerified: {
      type: Boolean,
      default: false,
    },
    phoneVerificationOTP: {
      type: String,
      select: false,
    },
    phoneVerificationOTPExpires: {
      type: Date,
      select: false,
    },
    // Subscription
    subscriptionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subscription',
      default: null,
    },
    planId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Plan',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Hash password and encrypt tokens before saving
userSchema.pre('save', async function () {
  // Hash password
  if (this.isModified('password')) {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
  }

  // Encrypt refreshToken
  if (this.isModified('refreshToken') && this.refreshToken) {
    if (!this.refreshToken.startsWith('U2FsdGVkX1')) {
      this.refreshToken = encryptionService.encrypt(this.refreshToken);
    }
  }

  // Encrypt resetPasswordToken
  if (this.isModified('resetPasswordToken') && this.resetPasswordToken) {
    if (!this.resetPasswordToken.startsWith('U2FsdGVkX1')) {
      this.resetPasswordToken = encryptionService.encrypt(this.resetPasswordToken);
    }
  }

  // Encrypt phoneVerificationOTP
  if (this.isModified('phoneVerificationOTP') && this.phoneVerificationOTP) {
    if (!this.phoneVerificationOTP.startsWith('U2FsdGVkX1')) {
      this.phoneVerificationOTP = encryptionService.encrypt(this.phoneVerificationOTP);
    }
  }

  if (this.isModified('security.totpSecret') && this.security?.totpSecret) {
    if (!this.security.totpSecret.startsWith('U2FsdGVkX1')) {
      this.security.totpSecret = encryptionService.encrypt(this.security.totpSecret);
    }
  }
});

// Compare password method
userSchema.methods.comparePassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

// Verify refresh token
userSchema.methods.verifyRefreshToken = function (token) {
  try {
    if (!this.refreshToken) return false;
    const decrypted = encryptionService.decrypt(this.refreshToken);
    return decrypted === token;
  } catch (error) {
    return false;
  }
};

// Verify reset password token
userSchema.methods.verifyResetPasswordToken = function (token) {
  try {
    if (!this.resetPasswordToken) return false;
    const decrypted = encryptionService.decrypt(this.resetPasswordToken);
    return decrypted === token;
  } catch (error) {
    return false;
  }
};

// Verify phone verification OTP
userSchema.methods.verifyPhoneOTP = function (otp) {
  try {
    if (!this.phoneVerificationOTP) return false;
    const decrypted = encryptionService.decrypt(this.phoneVerificationOTP);
    return decrypted === otp;
  } catch (error) {
    return false;
  }
};

// Remove password from JSON response
userSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.password;
  delete obj.refreshToken;
  delete obj.resetPasswordToken;
  delete obj.resetPasswordExpire;
  delete obj.phoneVerificationOTP;
  delete obj.phoneVerificationOTPExpires;
  if (obj.security) {
    delete obj.security.totpSecret;
    if (Array.isArray(obj.security.backupCodes)) {
      obj.security.backupCodes = obj.security.backupCodes.map((code) => ({
        usedAt: code.usedAt,
        createdAt: code.createdAt,
      }));
    }
  }
  return obj;
};

const User = mongoose.model('User', userSchema);

export default User;
