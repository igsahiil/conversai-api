import Campaign from '../models/Campaign.js';
import Group from '../models/Group.js';
import Client from '../models/Client.js';
import logger from '../utils/logger.js';

// Debug campaign execution
export const debugCampaign = async (campaignId) => {
  try {
    logger.info(`=== DEBUGGING CAMPAIGN ${campaignId} ===`);
    
    const campaign = await Campaign.findById(campaignId).populate('clientId');
    if (!campaign) {
      logger.error('Campaign not found');
      return;
    }

    logger.info(`Campaign Status: ${campaign.status}`);
    logger.info(`Campaign Type: ${campaign.type}`);
    logger.info(`Target Type: ${campaign.targetType}`);
    logger.info(`Client ID: ${campaign.clientId._id}`);
    logger.info(`Progress: ${JSON.stringify(campaign.progress)}`);
    logger.info(`Errors: ${campaign.errors.length}`);

    // Check client WhatsApp connection
    const client = campaign.clientId;
    logger.info(`Client WhatsApp Connected: ${client.isWhatsAppConnected()}`);
    
    const whatsappCreds = client.getDecryptedWhatsAppCredentials();
    logger.info(`WhatsApp Credentials Valid: ${!!(whatsappCreds?.accessToken && whatsappCreds?.phoneNumberId)}`);

    // Check recipients
    const recipients = await campaign.calculateRecipients();
    logger.info(`Calculated Recipients: ${recipients.length}`);
    
    if (recipients.length > 0) {
      logger.info(`First recipient: ${recipients[0].phoneNumber} - ${recipients[0].name}`);
    }

    // Check group details if targeting groups
    if (campaign.targetType === 'groups' && campaign.targetGroups.length > 0) {
      const groupId = campaign.targetGroups[0];
      const group = await Group.findById(groupId);
      
      if (group) {
        logger.info(`Group Name: ${group.name}`);
        logger.info(`Group Contact Count: ${group.contactCount}`);
        
        const groupContacts = await group.getContacts();
        logger.info(`Actual Group Contacts: ${groupContacts.contacts.length}`);
        
        if (groupContacts.contacts.length > 0) {
          logger.info(`First group contact: ${groupContacts.contacts[0].phoneNumber} - ${groupContacts.contacts[0].name}`);
        }
      } else {
        logger.error('Group not found');
      }
    }

    logger.info(`=== END DEBUG ===`);
    return campaign;
  } catch (error) {
    logger.error(`Debug campaign error: ${error.message}`);
    throw error;
  }
};

// Test campaign execution manually
export const testCampaignExecution = async (campaignId) => {
  try {
    logger.info(`=== TESTING CAMPAIGN EXECUTION ${campaignId} ===`);
    
    const campaign = await Campaign.findById(campaignId);
    if (!campaign) {
      logger.error('Campaign not found');
      return;
    }

    // Reset campaign status if needed
    if (campaign.status === 'failed') {
      campaign.status = 'draft';
      campaign.progress = {
        totalRecipients: 0,
        sentCount: 0,
        deliveredCount: 0,
        readCount: 0,
        failedCount: 0,
        optOutCount: 0,
      };
      campaign.errors = [];
      await campaign.save();
      logger.info('Campaign reset to draft status');
    }

    // Start campaign
    const recipients = await campaign.startCampaign();
    logger.info(`Campaign started with ${recipients.length} recipients`);
    
    // Wait a bit and check status
    setTimeout(async () => {
      const updatedCampaign = await Campaign.findById(campaignId);
      logger.info(`Campaign status after 5 seconds: ${updatedCampaign.status}`);
      logger.info(`Progress: ${JSON.stringify(updatedCampaign.progress)}`);
    }, 5000);

    logger.info(`=== TEST EXECUTION STARTED ===`);
    return campaign;
  } catch (error) {
    logger.error(`Test campaign execution error: ${error.message}`);
    throw error;
  }
};
