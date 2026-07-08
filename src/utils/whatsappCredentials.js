import WhatsAppNumber from '../models/WhatsAppNumber.js';

export const resolveWhatsAppCredentials = async (client, requestedPhoneNumberId = null) => {
  if (!client?.isWhatsAppConnected?.()) {
    return null;
  }

  const creds = client.getDecryptedWhatsAppCredentials();
  let phoneNumberId = requestedPhoneNumberId || null;
  let whatsappNumber = null;

  if (phoneNumberId) {
    whatsappNumber = await WhatsAppNumber.findOne({
      clientId: client._id,
      phoneNumberId,
    });
  }

  if (!phoneNumberId) {
    whatsappNumber = await WhatsAppNumber.findOne({
      clientId: client._id,
      isDefault: true,
      status: { $ne: 'disconnected' },
    });
    phoneNumberId = whatsappNumber?.phoneNumberId || null;
  }

  if (!phoneNumberId) {
    phoneNumberId = creds.phoneNumberId || null;
  }

  if (!phoneNumberId) {
    whatsappNumber = await WhatsAppNumber.findOne({
      clientId: client._id,
      status: 'active',
    }).sort({ lastSync: -1, createdAt: 1 });
    phoneNumberId = whatsappNumber?.phoneNumberId || null;
  }

  return {
    ...creds,
    phoneNumberId,
    whatsappNumber,
  };
};
