import Country from '../models/Country.js';
import { writeAuditLog } from '../services/auditService.js';
import { parseQueryParams } from '../utils/adminUtils.js';

const serializeCountry = (country) => ({
  _id: country._id,
  name: country.name,
  iso2: country.iso2,
  iso: country.flagIso,
  callingCode: country.callingCode,
  minLength: country.minLength,
  maxLength: country.maxLength,
  length: country.minLength === country.maxLength ? country.maxLength : undefined,
  placeholder: country.placeholder,
  nationalFormat: country.nationalFormat,
  isActive: country.isActive,
  sortOrder: country.sortOrder,
});

export const listActiveCountries = async (req, res, next) => {
  try {
    const countries = await Country.find({ isActive: true }).sort({ name: 1 });
    res.status(200).json({ success: true, count: countries.length, data: countries.map(serializeCountry) });
  } catch (error) {
    next(error);
  }
};

export const adminListCountries = async (req, res, next) => {
  try {
    const { query, sort, page, limit, skip } = parseQueryParams(req);
    if (req.query.status === 'active') query.isActive = true;
    if (req.query.status === 'inactive') query.isActive = false;
    if (req.query.search) {
      const searchRegex = { $regex: req.query.search, $options: 'i' };
      query.$or = [{ name: searchRegex }, { iso2: searchRegex }, { callingCode: searchRegex }];
    }

    const [countries, total] = await Promise.all([
      Country.find(query).sort(Object.keys(sort).length ? sort : { name: 1 }).skip(skip).limit(limit),
      Country.countDocuments(query),
    ]);

    res.status(200).json({
      success: true,
      count: countries.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      data: countries.map(serializeCountry),
    });
  } catch (error) {
    next(error);
  }
};

export const adminUpdateCountry = async (req, res, next) => {
  try {
    const allowed = ['isActive', 'placeholder', 'minLength', 'maxLength', 'sortOrder'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)));
    const country = await Country.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true });
    if (!country) return res.status(404).json({ success: false, message: 'Country not found' });

    await writeAuditLog({
      req,
      action: country.isActive ? 'activated' : 'updated',
      resourceType: 'country',
      resourceId: country._id,
      resourceLabel: country.name,
      after: country.toObject(),
    });

    res.status(200).json({ success: true, message: 'Country updated', data: serializeCountry(country) });
  } catch (error) {
    next(error);
  }
};

export const adminCountriesBulkAction = async (req, res, next) => {
  try {
    const { ids = [], action } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'No country IDs provided' });
    }

    if (!['activate', 'deactivate'].includes(action)) {
      return res.status(400).json({ success: false, message: `Unsupported bulk action: ${action}` });
    }

    const isActive = action === 'activate';
    const result = await Country.updateMany({ _id: { $in: ids } }, { $set: { isActive } });

    await writeAuditLog({
      req,
      action: `bulk_${action}`,
      resourceType: 'country',
      metadata: { count: ids.length, ids, matched: result.matchedCount, modified: result.modifiedCount },
    });

    res.status(200).json({
      success: true,
      message: `Countries ${isActive ? 'activated' : 'deactivated'}`,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};
