import logger from './logger.js';

/**
 * Common query parsing helper for system admin list routes
 */
export const parseQueryParams = (req) => {
  const query = {};

  // Date filtering
  if (req.query.dateFrom || req.query.dateTo) {
    query.createdAt = {};
    if (req.query.dateFrom) {
      query.createdAt.$gte = new Date(req.query.dateFrom);
    }
    if (req.query.dateTo) {
      // Set to end of day if only date is passed
      const toDate = new Date(req.query.dateTo);
      if (req.query.dateTo.length <= 10) {
        toDate.setHours(23, 59, 59, 999);
      }
      query.createdAt.$lte = toDate;
    }
  }

  // Selected IDs filtering for exports/bulk
  if (req.query.ids) {
    const idsArray = typeof req.query.ids === 'string' 
      ? req.query.ids.split(',').map(id => id.trim()).filter(Boolean)
      : Array.isArray(req.query.ids) ? req.query.ids : [];
      
    if (idsArray.length > 0) {
      query._id = { $in: idsArray };
    }
  }

  // Sorting
  const sortBy = req.query.sortBy || 'createdAt';
  const sortOrder = req.query.sortOrder === 'asc' ? 1 : -1;
  const sort = { [sortBy]: sortOrder };

  // Pagination
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 20), 100);
  const skip = (page - 1) * limit;

  return { query, sort, page, limit, skip };
};

/**
 * Generates and sends a CSV response for admin data
 */
export const sendCSVResponse = (res, data, filenamePrefix) => {
  try {
    let csvContent = '';
    if (data && data.length > 0) {
      const headers = Object.keys(data[0]);
      csvContent += headers.join(',') + '\n';
      
      data.forEach((row) => {
        const line = headers.map(header => {
          let val = row[header];
          if (val === null || val === undefined) {
            val = '';
          }
          // Convert date objects to ISO string
          if (val instanceof Date) {
            val = val.toISOString();
          }
          // Escape quotes and wrap in quotes
          const escaped = String(val).replace(/"/g, '""');
          return `"${escaped}"`;
        }).join(',');
        
        csvContent += line + '\n';
      });
    } else {
      csvContent = 'No data matching selection\n';
    }

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filenamePrefix}-${Date.now()}.csv"`);
    return res.status(200).send(csvContent);
  } catch (err) {
    logger.error(`CSV export error: ${err.message}`);
    return res.status(500).json({ success: false, message: 'Failed to generate CSV export' });
  }
};
