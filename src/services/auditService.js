import AuditLog from '../models/AuditLog.js';
import logger from '../utils/logger.js';

export const writeAuditLog = async ({
  req,
  action,
  resourceType,
  resourceId,
  resourceLabel,
  before,
  after,
  metadata,
}) => {
  try {
    return await AuditLog.create({
      actorId: req?.user?._id,
      actorName: req?.user?.name || req?.user?.email || req?.user?.phoneNumber,
      action,
      resourceType,
      resourceId,
      resourceLabel,
      before,
      after,
      metadata,
      ip: req?.ip,
      userAgent: req?.headers?.['user-agent'],
    });
  } catch (error) {
    logger.error(`Audit log error: ${error.message}`);
    return null;
  }
};

export default { writeAuditLog };
