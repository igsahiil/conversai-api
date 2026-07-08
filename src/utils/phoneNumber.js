const DEFAULT_COUNTRY_CODE = process.env.DEFAULT_COUNTRY_CODE || '91';

export const normalizePhoneNumber = (value, countryCode = DEFAULT_COUNTRY_CODE) => {
  if (value === undefined || value === null) return '';

  const raw = String(value).trim();
  if (!raw) return '';

  const cleaned = raw.replace(/[^\d+]/g, '');
  if (!cleaned) return '';

  if (cleaned.startsWith('+')) {
    return `+${cleaned.slice(1).replace(/\D/g, '')}`;
  }

  if (cleaned.startsWith('00')) {
    return `+${cleaned.slice(2).replace(/\D/g, '')}`;
  }

  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';

  if (digits.length === 10 && countryCode) {
    return `+${countryCode}${digits}`;
  }

  if (countryCode && digits.startsWith(countryCode) && digits.length > countryCode.length + 6) {
    return `+${digits}`;
  }

  return digits;
};

export const phoneNumberHash = (phoneNumber, encryptionService) =>
  encryptionService.hash(normalizePhoneNumber(phoneNumber));

export const toWhatsAppRecipient = (value) =>
  normalizePhoneNumber(value).replace(/^\+/, '');
