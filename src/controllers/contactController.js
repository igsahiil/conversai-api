import Contact from '../models/Contact.js';
import Client from '../models/Client.js';
import logger from '../utils/logger.js';
import { Parser } from 'json2csv';
import csv from 'csv-parser';
import { Readable } from 'stream';
import { syncContactProfile, batchSyncContacts } from '../utils/whatsappProfileSync.js';
import { emitContactUpdated, emitBulkContactUpdate } from '../services/socketService.js';
import { createNotification } from '../services/notificationService.js';
import encryptionService from '../utils/encryption.js';
import { normalizePhoneNumber } from '../utils/phoneNumber.js';
import GroupMembership from '../models/GroupMembership.js';

const addPhoneNumberScope = (query, phoneNumberId) => {
  if (phoneNumberId) query.phoneNumberId = phoneNumberId;
  return query;
};

// @desc    Get all contacts for a client
// @route   GET /api/v1/contacts?clientId=xxx
// @access  Private
export const getContacts = async (req, res, next) => {
  try {
    const { clientId, status, search, phoneNumberId, groupId } = req.query;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip = (page - 1) * limit;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    // Get client and verify access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Build query
    const query = addPhoneNumberScope({ clientId }, phoneNumberId);

    if (status) {
      query.status = status;
    }

    if (search) {
      const normalizedSearchPhone = normalizePhoneNumber(search);
      query.$or = [
        { phoneNumber: { $regex: search, $options: 'i' } },
        { name: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        ...(normalizedSearchPhone
          ? [{ phoneNumberHash: encryptionService.hash(normalizedSearchPhone) }]
          : []),
      ];
    }

    // Advanced filters
    const { tags, segments, lifecycleStage, marketingOptInStatus, minEngagementScore, isVIP } = req.query;

    if (tags) {
      const tagArray = Array.isArray(tags) ? tags : tags.split(',');
      query.tags = { $in: tagArray };
    }

    if (segments) {
      const segmentArray = Array.isArray(segments) ? segments : segments.split(',');
      query.segments = { $in: segmentArray };
    }

    if (lifecycleStage) {
      query.lifecycleStage = lifecycleStage;
    }

    if (marketingOptInStatus) {
      query['marketingOptIn.status'] = marketingOptInStatus;
    }

    if (minEngagementScore) {
      query.engagementScore = { $gte: parseInt(minEngagementScore) };
    }

    if (isVIP !== undefined) {
      query.isVIP = isVIP === 'true';
    }

    if (groupId) {
      const memberships = await GroupMembership.find({
        groupId,
        isActive: true,
      }).select('contactId');
      query._id = { $in: memberships.map((membership) => membership.contactId) };
    }

    const contacts = await Contact.find(query)
      .sort({ lastMessageAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Contact.countDocuments(query);

    // Decrypt contacts before sending
    const decryptedContacts = contacts.map(contact => contact.getDecryptedData());

    res.status(200).json({
      success: true,
      count: contacts.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: decryptedContacts,
    });
  } catch (error) {
    logger.error(`Get contacts error: ${error.message}`);
    next(error);
  }
};

// @desc    Get single contact
// @route   GET /api/v1/contacts/:id
// @access  Private
export const getContact = async (req, res, next) => {
  try {
    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    // Check authorization
    const client = await Client.findById(contact.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this contact',
      });
    }

    // Decrypt contact before sending
    const decryptedContact = contact.getDecryptedData();

    res.status(200).json({
      success: true,
      data: decryptedContact,
    });
  } catch (error) {
    logger.error(`Get contact error: ${error.message}`);
    next(error);
  }
};

// @desc    Create contact manually
// @route   POST /api/v1/contacts
// @access  Private
export const createContact = async (req, res, next) => {
  try {
    const {
      clientId,
      phoneNumber,
      phoneNumberId,
      name,
      email,
      tags,
      customFields,
      notes,
      countryCode,
    } = req.body;
    const normalizedPhoneNumber = normalizePhoneNumber(phoneNumber, countryCode);

    // Get client and verify access
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to create contacts for this client',
      });
    }

    // Check if contact already exists
    const existingContact = await Contact.findOne(
      addPhoneNumberScope(
        { clientId, phoneNumberHash: encryptionService.hash(normalizedPhoneNumber) },
        phoneNumberId
      )
    );
    if (existingContact) {
      return res.status(400).json({
        success: false,
        message: 'Contact with this phone number already exists',
      });
    }

    const contact = await Contact.create({
      clientId,
      phoneNumber: normalizedPhoneNumber,
      phoneNumberId,
      name,
      email,
      tags,
      customFields,
      notes,
      source: 'manual',
      marketingOptIn: {
        status: 'opted_in',
        optInDate: new Date(),
        optInMethod: 'manual',
      },
    });

    logger.info(`Contact created: ${normalizedPhoneNumber} for client ${client.name}`);
    await createNotification({
      clientId,
      type: 'contact',
      action: 'created',
      title: `Contact created: ${name || normalizedPhoneNumber}`,
      description: `${normalizedPhoneNumber} was added to contacts.`,
      link: '/admin/contacts',
      metadata: { contactId: contact._id, phoneNumber: normalizedPhoneNumber },
    });

    // Decrypt contact before sending
    const decryptedContact = contact.getDecryptedData();

    res.status(201).json({
      success: true,
      message: 'Contact created successfully',
      data: decryptedContact,
    });
  } catch (error) {
    logger.error(`Create contact error: ${error.message}`);
    next(error);
  }
};

// @desc    Update contact
// @route   PUT /api/v1/contacts/:id
// @access  Private
export const updateContact = async (req, res, next) => {
  try {
    const {
      name,
      email,
      tags,
      segments,
      customFields,
      notes,
      status,
      source,
      leadScore,
      profilePicUrl,
      lifecycleStage,
      marketingOptIn,
      isVIP,
      preferences,
    } = req.body;

    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    // Check authorization
    const client = await Client.findById(contact.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this contact',
      });
    }

    // Update basic fields
    if (name !== undefined) contact.name = name;
    if (email !== undefined) contact.email = email;
    if (tags !== undefined) contact.tags = tags;
    if (segments !== undefined) contact.segments = segments;
    if (customFields !== undefined) contact.customFields = customFields;
    if (notes !== undefined) contact.notes = notes;
    if (status !== undefined) contact.status = status;
    if (source !== undefined) contact.source = source;
    if (leadScore !== undefined) contact.leadScore = leadScore;
    if (profilePicUrl !== undefined) contact.profilePicUrl = profilePicUrl;
    if (lifecycleStage !== undefined) contact.lifecycleStage = lifecycleStage;
    if (isVIP !== undefined) contact.isVIP = isVIP;

    // Update marketing opt-in status
    if (marketingOptIn !== undefined) {
      if (!contact.marketingOptIn) {
        contact.marketingOptIn = {};
      }
      if (marketingOptIn.status !== undefined) {
        contact.marketingOptIn.status = marketingOptIn.status;
        // Auto-set opt-in/out dates
        if (marketingOptIn.status === 'opted_in' && !contact.marketingOptIn.optInDate) {
          contact.marketingOptIn.optInDate = new Date();
        }
        if (marketingOptIn.status === 'opted_out' && !contact.marketingOptIn.optOutDate) {
          contact.marketingOptIn.optOutDate = new Date();
        }
      }
      if (marketingOptIn.optInMethod !== undefined) {
        contact.marketingOptIn.optInMethod = marketingOptIn.optInMethod;
      }
      if (marketingOptIn.consentText !== undefined) {
        contact.marketingOptIn.consentText = marketingOptIn.consentText;
      }
    }

    // Update preferences if provided
    if (preferences !== undefined) {
      contact.preferences = { ...contact.preferences, ...preferences };
    }

    await contact.save();

    logger.info(`Contact updated: ${contact.phoneNumber}`);
    await createNotification({
      clientId: contact.clientId,
      type: 'contact',
      action: 'updated',
      title: `Contact updated: ${contact.name || contact.phoneNumber}`,
      description: 'Contact details were updated.',
      link: '/admin/contacts',
      metadata: { contactId: contact._id, phoneNumber: contact.phoneNumber },
    });

    // Decrypt contact before sending
    const decryptedContact = contact.getDecryptedData();

    res.status(200).json({
      success: true,
      message: 'Contact updated successfully',
      data: decryptedContact,
    });
  } catch (error) {
    logger.error(`Update contact error: ${error.message}`);
    next(error);
  }
};

// @desc    Delete contact
// @route   DELETE /api/v1/contacts/:id
// @access  Private
export const deleteContact = async (req, res, next) => {
  try {
    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    // Check authorization
    const client = await Client.findById(contact.clientId);
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this contact',
      });
    }

    await contact.deleteOne();

    logger.info(`Contact deleted: ${contact.phoneNumber}`);
    await createNotification({
      clientId: contact.clientId,
      type: 'contact',
      action: 'deleted',
      title: `Contact deleted: ${contact.name || contact.phoneNumber}`,
      description: `${contact.phoneNumber} was removed from contacts.`,
      link: '/admin/contacts',
      metadata: { contactId: contact._id, phoneNumber: contact.phoneNumber },
    });

    res.status(200).json({
      success: true,
      message: 'Contact deleted successfully',
    });
  } catch (error) {
    logger.error(`Delete contact error: ${error.message}`);
    next(error);
  }
};

// @desc    Block contact
// @route   PUT /api/v1/contacts/:id/block
// @access  Private
export const blockContact = async (req, res, next) => {
  try {
    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    await contact.block();

    // Decrypt contact before sending
    const decryptedContact = contact.getDecryptedData();

    res.status(200).json({
      success: true,
      message: 'Contact blocked successfully',
      data: decryptedContact,
    });
  } catch (error) {
    logger.error(`Block contact error: ${error.message}`);
    next(error);
  }
};

// @desc    Unblock contact
// @route   PUT /api/v1/contacts/:id/unblock
// @access  Private
export const unblockContact = async (req, res, next) => {
  try {
    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    await contact.unblock();

    // Decrypt contact before sending
    const decryptedContact = contact.getDecryptedData();

    res.status(200).json({
      success: true,
      message: 'Contact unblocked successfully',
      data: decryptedContact,
    });
  } catch (error) {
    logger.error(`Unblock contact error: ${error.message}`);
    next(error);
  }
};

// @desc    Get contact statistics
// @route   GET /api/v1/contacts/stats?clientId=xxx
// @access  Private
export const getContactStats = async (req, res, next) => {
  try {
    const { clientId, phoneNumberId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const baseQuery = addPhoneNumberScope({ clientId }, phoneNumberId);
    const totalContacts = await Contact.countDocuments(baseQuery);
    const activeContacts = await Contact.countDocuments({ 
      ...baseQuery,
      status: 'active' 
    });
    const blockedContacts = await Contact.countDocuments({ 
      ...baseQuery,
      status: 'blocked' 
    });
    const archivedContacts = await Contact.countDocuments({ 
      ...baseQuery,
      status: 'archived' 
    });

    // Get contacts by source
    const whatsappContacts = await Contact.countDocuments({ 
      ...baseQuery,
      source: 'whatsapp' 
    });
    const manualContacts = await Contact.countDocuments({ 
      ...baseQuery,
      source: 'manual' 
    });

    res.status(200).json({
      success: true,
      data: {
        total: totalContacts,
        active: activeContacts,
        blocked: blockedContacts,
        archived: archivedContacts,
        bySource: {
          whatsapp: whatsappContacts,
          manual: manualContacts,
        },
      },
    });
  } catch (error) {
    logger.error(`Get contact stats error: ${error.message}`);
    next(error);
  }
};

// @desc    Bulk update contacts
// @route   PUT /api/v1/contacts/bulk
// @access  Private
export const bulkUpdateContacts = async (req, res, next) => {
  try {
    const { contactIds, updates, phoneNumberId } = req.body;

    if (!contactIds || !Array.isArray(contactIds) || contactIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'contactIds array is required',
      });
    }

    const allowedUpdates = ['tags', 'segments', 'lifecycleStage', 'status', 'assignedTo', 'isVIP'];
    const updateFields = {};

    Object.keys(updates).forEach(key => {
      if (allowedUpdates.includes(key)) {
        if (key === 'tags' || key === 'segments') {
          updateFields[key] = updates[key];
        } else {
          updateFields[key] = updates[key];
        }
      }
    });

    const result = await Contact.updateMany(
      addPhoneNumberScope({ _id: { $in: contactIds } }, phoneNumberId),
      { $set: updateFields }
    );

    logger.info(`Bulk updated ${result.modifiedCount} contacts`);

    res.status(200).json({
      success: true,
      message: `${result.modifiedCount} contacts updated successfully`,
      data: {
        matchedCount: result.matchedCount,
        modifiedCount: result.modifiedCount,
      },
    });
  } catch (error) {
    logger.error(`Bulk update contacts error: ${error.message}`);
    next(error);
  }
};

// @desc    Bulk delete contacts
// @route   DELETE /api/v1/contacts/bulk
// @access  Private
export const bulkDeleteContacts = async (req, res, next) => {
  try {
    const { contactIds, phoneNumberId } = req.body;

    if (!contactIds || !Array.isArray(contactIds) || contactIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'contactIds array is required',
      });
    }

    const result = await Contact.deleteMany(
      addPhoneNumberScope({ _id: { $in: contactIds } }, phoneNumberId)
    );

    logger.info(`Bulk deleted ${result.deletedCount} contacts`);

    res.status(200).json({
      success: true,
      message: `${result.deletedCount} contacts deleted successfully`,
      data: {
        deletedCount: result.deletedCount,
      },
    });
  } catch (error) {
    logger.error(`Bulk delete contacts error: ${error.message}`);
    next(error);
  }
};

// @desc    Opt-in contact for marketing
// @route   PUT /api/v1/contacts/:id/opt-in
// @access  Private
export const optInContact = async (req, res, next) => {
  try {
    const { method, consentText } = req.body;
    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    await contact.optIn(method, consentText);

    logger.info(`Contact ${contact.phoneNumber} opted in for marketing`);

    // Decrypt contact before sending
    const decryptedContact = contact.getDecryptedData();

    res.status(200).json({
      success: true,
      message: 'Contact opted in successfully',
      data: decryptedContact,
    });
  } catch (error) {
    logger.error(`Opt-in contact error: ${error.message}`);
    next(error);
  }
};

// @desc    Opt-out contact from marketing
// @route   PUT /api/v1/contacts/:id/opt-out
// @access  Private
export const optOutContact = async (req, res, next) => {
  try {
    const { reason } = req.body;
    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    await contact.optOut(reason);

    logger.info(`Contact ${contact.phoneNumber} opted out from marketing`);

    // Decrypt contact before sending
    const decryptedContact = contact.getDecryptedData();

    res.status(200).json({
      success: true,
      message: 'Contact opted out successfully',
      data: decryptedContact,
    });
  } catch (error) {
    logger.error(`Opt-out contact error: ${error.message}`);
    next(error);
  }
};

// @desc    Add contact to segment
// @route   PUT /api/v1/contacts/:id/segments
// @access  Private
export const addContactToSegment = async (req, res, next) => {
  try {
    const { segment } = req.body;
    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    await contact.addToSegment(segment);

    // Decrypt contact before sending
    const decryptedContact = contact.getDecryptedData();

    res.status(200).json({
      success: true,
      message: 'Contact added to segment',
      data: decryptedContact,
    });
  } catch (error) {
    logger.error(`Add contact to segment error: ${error.message}`);
    next(error);
  }
};

// @desc    Remove contact from segment
// @route   DELETE /api/v1/contacts/:id/segments/:segment
// @access  Private
export const removeContactFromSegment = async (req, res, next) => {
  try {
    const { segment } = req.params;
    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    await contact.removeFromSegment(segment);

    // Decrypt contact before sending
    const decryptedContact = contact.getDecryptedData();

    res.status(200).json({
      success: true,
      message: 'Contact removed from segment',
      data: decryptedContact,
    });
  } catch (error) {
    logger.error(`Remove contact from segment error: ${error.message}`);
    next(error);
  }
};

// @desc    Export contacts to CSV
// @route   GET /api/v1/contacts/export?clientId=xxx
// @access  Private
export const exportContacts = async (req, res, next) => {
  try {
    const { clientId, phoneNumberId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const contacts = await Contact.find(addPhoneNumberScope({ clientId }, phoneNumberId));
    const decryptedContacts = contacts.map(contact => contact.getDecryptedData());

    const fields = [
      'phoneNumber',
      'name',
      'email',
      'tags',
      'segments',
      'lifecycleStage',
      'marketingOptIn.status',
      'engagementScore',
      'leadScore',
      'totalMessages',
      'lastMessageAt',
      'status',
      'source',
      'createdAt',
    ];

    const parser = new Parser({ fields });
    const csv = parser.parse(decryptedContacts);

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename=contacts-${Date.now()}.csv`);
    res.status(200).send(csv);

    logger.info(`Exported ${contacts.length} contacts for client ${clientId}`);
  } catch (error) {
    logger.error(`Export contacts error: ${error.message}`);
    next(error);
  }
};

// @desc    Import contacts from CSV
// @route   POST /api/v1/contacts/import
// @access  Private
export const importContacts = async (req, res, next) => {
  try {
    const { clientId, csvData, optInStatus, phoneNumberId, defaultCountryCode } = req.body;

    if (!clientId || !csvData) {
      return res.status(400).json({
        success: false,
        message: 'clientId and csvData are required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    const results = {
      total: 0,
      created: 0,
      updated: 0,
      failed: 0,
      errors: [],
    };

    const stream = Readable.from([csvData]);
    const contacts = [];

    stream
      .pipe(csv())
      .on('data', (row) => {
        contacts.push(row);
      })
      .on('end', async () => {
        results.total = contacts.length;

        for (const row of contacts) {
          try {
            if (!row.phoneNumber) {
              results.failed++;
              results.errors.push({ row, error: 'Phone number is required' });
              continue;
            }

            const phoneNumber = normalizePhoneNumber(
              row.phoneNumber,
              row.countryCode || defaultCountryCode
            );
            const existingContact = await Contact.findOne({
              clientId,
              ...(phoneNumberId ? { phoneNumberId } : {}),
              phoneNumberHash: encryptionService.hash(phoneNumber),
            });

            const contactData = {
              clientId,
              phoneNumber,
              phoneNumberId,
              name: row.name || null,
              email: row.email || null,
              tags: row.tags ? row.tags.split(',').map(t => t.trim()) : [],
              segments: row.segments ? row.segments.split(',').map(s => s.trim()) : [],
              source: 'import',
              marketingOptIn: {
                status: optInStatus || 'unknown',
                optInMethod: 'import',
                optInDate: optInStatus === 'opted_in' ? new Date() : null,
              },
            };

            if (existingContact) {
              Object.assign(existingContact, contactData);
              await existingContact.save();
              results.updated++;
            } else {
              await Contact.create(contactData);
              results.created++;
            }
          } catch (error) {
            results.failed++;
            results.errors.push({ row, error: error.message });
          }
        }

        logger.info(`Imported contacts: ${results.created} created, ${results.updated} updated, ${results.failed} failed`);

        res.status(200).json({
          success: true,
          message: 'Contacts imported successfully',
          data: results,
        });
      });
  } catch (error) {
    logger.error(`Import contacts error: ${error.message}`);
    next(error);
  }
};

// @desc    Get contact segments
// @route   GET /api/v1/contacts/segments?clientId=xxx
// @access  Private
export const getContactSegments = async (req, res, next) => {
  try {
    const { clientId, phoneNumberId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const segments = await Contact.distinct('segments', addPhoneNumberScope({ clientId }, phoneNumberId));

    res.status(200).json({
      success: true,
      data: segments.filter(s => s),
    });
  } catch (error) {
    logger.error(`Get contact segments error: ${error.message}`);
    next(error);
  }
};

// @desc    Get contact tags
// @route   GET /api/v1/contacts/tags?clientId=xxx
// @access  Private
export const getContactTags = async (req, res, next) => {
  try {
    const { clientId, phoneNumberId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const tags = await Contact.distinct('tags', addPhoneNumberScope({ clientId }, phoneNumberId));

    res.status(200).json({
      success: true,
      data: tags.filter(t => t),
    });
  } catch (error) {
    logger.error(`Get contact tags error: ${error.message}`);
    next(error);
  }
};

// @desc    Record purchase for contact
// @route   POST /api/v1/contacts/:id/purchase
// @access  Private
export const recordContactPurchase = async (req, res, next) => {
  try {
    const { amount, currency } = req.body;
    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    await contact.recordPurchase(amount, currency);
    await contact.updateLifecycleStage('customer');

    // Decrypt contact before sending
    const decryptedContact = contact.getDecryptedData();

    res.status(200).json({
      success: true,
      message: 'Purchase recorded successfully',
      data: decryptedContact,
    });
  } catch (error) {
    logger.error(`Record contact purchase error: ${error.message}`);
    next(error);
  }
};

// @desc    Calculate and update engagement scores
// @route   POST /api/v1/contacts/calculate-engagement?clientId=xxx
// @access  Private
export const calculateEngagementScores = async (req, res, next) => {
  try {
    const { clientId, phoneNumberId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const contacts = await Contact.find(addPhoneNumberScope({ clientId }, phoneNumberId));
    let updated = 0;

    for (const contact of contacts) {
      contact.calculateEngagementScore();
      await contact.save();
      updated++;
    }

    logger.info(`Calculated engagement scores for ${updated} contacts`);

    res.status(200).json({
      success: true,
      message: `Engagement scores calculated for ${updated} contacts`,
      data: { updated },
    });
  } catch (error) {
    logger.error(`Calculate engagement scores error: ${error.message}`);
    next(error);
  }
};

// @desc    Sync single contact profile from WhatsApp
// @route   POST /api/v1/contacts/:id/sync-profile
// @access  Private
export const syncSingleContactProfile = async (req, res, next) => {
  try {
    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found',
      });
    }

    const client = await Client.findById(contact.clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized',
      });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp not connected for this client',
      });
    }

    // Sync profile from WhatsApp API
    const updatedContact = await syncContactProfile(contact, client);

    // Emit WebSocket event
    try {
      emitContactUpdated(client._id.toString(), updatedContact);
    } catch (socketError) {
      logger.error(`WebSocket emission error: ${socketError.message}`);
    }

    logger.info(`Contact profile synced for ${contact.phoneNumber}`);

    res.status(200).json({
      success: true,
      message: 'Contact profile synced successfully',
      data: updatedContact,
    });
  } catch (error) {
    logger.error(`Sync contact profile error: ${error.message}`);
    next(error);
  }
};

// @desc    Batch sync all contacts for a client
// @route   POST /api/v1/contacts/sync-all?clientId=xxx
// @access  Private
export const syncAllContactProfiles = async (req, res, next) => {
  try {
    const { clientId, phoneNumberId } = req.query;

    if (!clientId) {
      return res.status(400).json({
        success: false,
        message: 'clientId is required',
      });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found',
      });
    }

    // Check authorization
    if (req.user.role !== 'admin' && client.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized',
      });
    }

    if (!client.isWhatsAppConnected()) {
      return res.status(400).json({
        success: false,
        message: 'WhatsApp not connected for this client',
      });
    }

    // Get all contacts for this client
    const contacts = await Contact.find(addPhoneNumberScope({ clientId }, phoneNumberId));

    if (contacts.length === 0) {
      return res.status(200).json({
        success: true,
        message: 'No contacts to sync',
        data: { total: 0, synced: 0, failed: 0, skipped: 0 },
      });
    }

    // Start batch sync in background
    res.status(202).json({
      success: true,
      message: `Batch sync started for ${contacts.length} contacts. This may take a few minutes.`,
      data: {
        total: contacts.length,
        status: 'processing',
      },
    });

    // Process sync in background
    batchSyncContacts(contacts, client)
      .then((results) => {
        logger.info(`Batch sync completed for client ${clientId}: ${JSON.stringify(results)}`);
        
        // Emit WebSocket event
        try {
          emitBulkContactUpdate(client._id.toString(), results.synced, 'profile_sync');
        } catch (socketError) {
          logger.error(`WebSocket emission error: ${socketError.message}`);
        }
      })
      .catch((error) => {
        logger.error(`Batch sync error for client ${clientId}: ${error.message}`);
      });

  } catch (error) {
    logger.error(`Sync all contacts error: ${error.message}`);
    next(error);
  }
};

export default {
  getContacts,
  getContact,
  createContact,
  updateContact,
  deleteContact,
  blockContact,
  unblockContact,
  getContactStats,
  bulkUpdateContacts,
  bulkDeleteContacts,
  optInContact,
  optOutContact,
  addContactToSegment,
  removeContactFromSegment,
  exportContacts,
  importContacts,
  getContactSegments,
  getContactTags,
  recordContactPurchase,
  calculateEngagementScores,
  syncSingleContactProfile,
  syncAllContactProfiles,
};
