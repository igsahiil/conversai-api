import axios from 'axios';
import logger from '../utils/logger.js';
import Settings from '../models/Settings.js';

// ── Env-var defaults (fallback when DB has no config saved yet) ───────────────
const ENV_DEFAULTS = {
  odoo_url:        process.env.ODOO_URL         || 'https://demo.worldfreighterp.com',
  sales_team:      process.env.ODOO_SALES_TEAM  || 'Inside Sales',
  default_country: process.env.ODOO_DEFAULT_COUNTRY || 'india',
  database:        process.env.ODOO_DATABASE    || '',
  api_key:         process.env.ODOO_API_KEY     || '',
};

// ── Load config: DB first, env vars as fallback ───────────────────────────────
// userId is optional; when omitted (e.g. from webhook) we find any user with odoo settings
const getOdooConfig = async (userId = null) => {
  try {
    let rows;
    if (userId) {
      rows = await Settings.find({ userId, category: 'odoo' });
    } else {
      // Webhook path: pick first user that has odoo settings saved
      rows = await Settings.find({ category: 'odoo' }).sort({ updatedAt: -1 });
    }
    const db = {};
    rows.forEach((r) => { db[r.key] = (r.getDecryptedValue ? r.getDecryptedValue() : r.value || '').trim(); });
    return {
      odoo_url:        (db.odoo_url        || ENV_DEFAULTS.odoo_url).trim(),
      sales_team:      (db.sales_team      || ENV_DEFAULTS.sales_team).trim(),
      default_country: (db.default_country || ENV_DEFAULTS.default_country).trim(),
      database:        (db.database        || ENV_DEFAULTS.database).trim(),
      api_key:         (db.api_key         || ENV_DEFAULTS.api_key).trim(),
    };
  } catch {
    return { ...ENV_DEFAULTS };
  }
};

// Odoo transport mode names: [SEA] Sea Freight, [AIR] Air Freight, [ROA] Road Freight
const getTransportModeCode = (mode) => {
  if (!mode) return 'SEA';
  const upper = mode.toUpperCase();
  if (upper.includes('AIR')) return 'AIR';
  if (upper.includes('SEA')) return 'SEA';
  if (upper.includes('ROAD') || upper.includes('ROA')) return 'ROA';
  return mode;
};

// ── GET /api/v1/integrations/odoo/settings ────────────────────────────────────
export const getOdooSettings = async (req, res) => {
  try {
    const cfg = await getOdooConfig(req.user._id);
    return res.status(200).json({
      success: true,
      data: {
        odoo_url:        cfg.odoo_url,
        sales_team:      cfg.sales_team,
        default_country: cfg.default_country,
        database:        cfg.database,
        api_key:         cfg.api_key ? '••••••••' : '',
        has_api_key:     !!cfg.api_key,
      },
    });
  } catch (error) {
    logger.error(`[OdooSettings] getOdooSettings error: ${error.message}`);
    return res.status(500).json({ success: false, error: error.message });
  }
};

// ── POST /api/v1/integrations/odoo/settings ───────────────────────────────────
export const saveOdooSettings = async (req, res) => {
  try {
    const { odoo_url, sales_team, default_country, database, api_key } = req.body;
    const userId = req.user._id;

    const fields = [
      { key: 'odoo_url',        value: (odoo_url || '').trim(),        isSensitive: false, dataType: 'url',    description: 'Odoo instance URL' },
      { key: 'sales_team',      value: (sales_team || '').trim(),      isSensitive: false, dataType: 'string', description: 'Default sales team name' },
      { key: 'default_country', value: (default_country || '').trim(), isSensitive: false, dataType: 'string', description: 'Default country for leads' },
      { key: 'database',        value: (database || '').trim(),        isSensitive: false, dataType: 'string', description: 'Odoo database name (multi-DB only)' },
    ];

    // Only update API key if a non-masked value was submitted
    if (api_key && api_key !== '••••••••') {
      fields.push({ key: 'api_key', value: api_key.trim(), isSensitive: true, dataType: 'string', description: 'Odoo API secret key (X-API-Key)' });
    }

    for (const f of fields) {
      if (f.value === undefined || f.value === null) continue;
      const existing = await Settings.findOne({ userId, category: 'odoo', key: f.key });
      if (existing) {
        existing.value = f.value;
        existing.isEncrypted = false;
        await existing.save();
      } else {
        await Settings.create({ userId, category: 'odoo', ...f });
      }
    }

    logger.info(`[OdooSettings] Settings saved by user ${userId}`);
    return res.status(200).json({ success: true, message: 'Odoo settings saved successfully' });
  } catch (error) {
    logger.error(`[OdooSettings] saveOdooSettings error: ${error.message}`);
    return res.status(500).json({ success: false, error: error.message });
  }
};

// ── POST /api/v1/integrations/odoo/test-connection ────────────────────────────
export const testOdooConnection = async (req, res) => {
  try {
    const cfg = await getOdooConfig(req.user._id);
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.api_key) headers['X-API-Key'] = cfg.api_key;
    if (cfg.database) headers['X-Odoo-Database'] = cfg.database;

    const response = await axios.post(
      `${cfg.odoo_url}/api/lead/list`,
      { limit: 1 },
      { headers, timeout: 10000 }
    );

    const data = response.data;
    if (data?.success === false) {
      return res.status(200).json({ success: false, error: data.error || 'Odoo returned failure', odoo_url: cfg.odoo_url });
    }

    logger.info(`[OdooSettings] Connection test OK — ${cfg.odoo_url}`);
    return res.status(200).json({
      success: true,
      message: 'Connection successful',
      odoo_url: cfg.odoo_url,
      lead_count: data?.total ?? null,
    });
  } catch (error) {
    const errMsg = error.response?.data?.error || error.response?.data || error.message;
    logger.error(`[OdooSettings] Connection test failed: ${JSON.stringify(errMsg)}`);
    return res.status(200).json({ success: false, error: String(errMsg), odoo_url: (await getOdooConfig(req.user._id)).odoo_url });
  }
};

// ── POST /api/v1/integrations/odoo/test-lead ──────────────────────────────────
export const testOdooLead = async (req, res) => {
  try {
    const cfg = await getOdooConfig(req.user._id);
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.api_key) headers['X-API-Key'] = cfg.api_key;
    if (cfg.database) headers['X-Odoo-Database'] = cfg.database;

    const payload = {
      street: 'WhatsApp',
      street2: 'Test Lead',
      country: cfg.default_country,
      transport_mode: 'SEA',
      sales_team: cfg.sales_team,
      contact_person: 'Test Contact (ConversAI)',
      email: 'test@conversai.io',
      phone: '+1000000000',
      mobile: '+1000000000',
      lead_category: 'warm',
      party_types: ['Shipper'],
      shipment_type: 'Import',
      cargo_description: 'Test cargo from ConversAI integration test',
      nature_of_business: 'Logistics',
      remarks: 'Auto-generated test lead — safe to delete',
    };

    const response = await axios.post(`${cfg.odoo_url}/api/lead/create`, payload, { headers, timeout: 15000 });
    const data = response.data;

    if (!data?.success) {
      return res.status(200).json({ success: false, error: data?.error || 'Lead creation returned failure' });
    }

    logger.info(`[OdooSettings] Test lead created: ${data.lead_no} (ID: ${data.lead_id})`);
    return res.status(200).json({
      success: true,
      message: `Test lead created: ${data.lead_no}`,
      lead_id: data.lead_id,
      lead_no: data.lead_no,
      prospect_id: data.prospect_id,
    });
  } catch (error) {
    const errMsg = error.response?.data?.error || error.response?.data || error.message;
    logger.error(`[OdooSettings] Test lead failed: ${JSON.stringify(errMsg)}`);
    return res.status(200).json({ success: false, error: String(errMsg) });
  }
};

export const createOdooLead = async (req, res) => {
  try {
    const {
      phoneNumber,
      contact_name,
      phone,
      email,
      company,
      shipment_type,
      transport_mode,
      cargo_type,
      cargo_description,
      // SEA
      sea_origin_port,
      sea_dest_port,
      // AIR
      air_origin_country,
      air_dest_country,
      air_origin_airport,
      air_dest_airport,
      // ROAD
      road_pickup_country,
      road_pickup_type,
      road_delivery_country,
      road_delivery_type,
      road_pickup_location,
      road_delivery_location,
    } = req.body;

    const modeCode = getTransportModeCode(transport_mode);

    // Build mode-specific fields using exact Odoo API field names
    let modeFields = {};
    let modeDetails = '';

    if (modeCode === 'SEA') {
      modeFields = {
        origin_port:      sea_origin_port || '',
        destination_port: sea_dest_port   || '',
      };
      modeDetails = `=== SEA FREIGHT ===\nOrigin Port: ${sea_origin_port || '-'}\nDestination Port: ${sea_dest_port || '-'}`;

    } else if (modeCode === 'AIR') {
      modeFields = {
        origin_country:      air_origin_country  || '',
        destination_country: air_dest_country    || '',
        origin_airport:      air_origin_airport  || '',
        destination_airport: air_dest_airport    || '',
      };
      modeDetails = `=== AIR FREIGHT ===\nOrigin Country: ${air_origin_country || '-'}\nDestination Country: ${air_dest_country || '-'}\nOrigin Airport: ${air_origin_airport || '-'}\nDestination Airport: ${air_dest_airport || '-'}`;

    } else if (modeCode === 'ROA') {
      modeFields = {
        pickup_country:        road_pickup_country   || '',
        delivery_country:      road_delivery_country || '',
        pickup_location_type:  road_pickup_type      || '',
        delivery_location_type: road_delivery_type   || '',
        pickup_location:       road_pickup_location  || '',
        delivery_location:     road_delivery_location || '',
      };
      modeDetails = `=== ROAD FREIGHT ===\nPickup Country: ${road_pickup_country || '-'}\nPickup Type: ${road_pickup_type || '-'}\nPickup Location: ${road_pickup_location || '-'}\nDelivery Country: ${road_delivery_country || '-'}\nDelivery Type: ${road_delivery_type || '-'}\nDelivery Location: ${road_delivery_location || '-'}`;
    }

    logger.info(`[OdooIntegration] Creating lead for: ${contact_name} (${phoneNumber})`);

    const cfg = await getOdooConfig();

    const odooPost = async (path, payload) => {
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.api_key) headers['X-API-Key'] = cfg.api_key;
      if (cfg.database) headers['X-Odoo-Database'] = cfg.database;
      const response = await axios.post(`${cfg.odoo_url}${path}`, payload, { headers });
      const data = response.data;
      if (data?.error) {
        const errMsg = typeof data.error === 'string'
          ? data.error
          : (data.error.data?.message || data.error.message || JSON.stringify(data.error));
        logger.error(`[OdooIntegration] Odoo returned error from ${path}: ${errMsg}`);
        throw new Error(errMsg);
      }
      return data;
    };

    const transportModeOdoo = getTransportModeCode(transport_mode);

    // Lead creation — new Odoo controller auto-creates prospect if not linked
    const leadResult = await odooPost('/api/lead/create', {
      street: 'WhatsApp',
      street2: 'Bot Inquiry',
      country: cfg.default_country,
      transport_mode: transportModeOdoo,
      sales_team: cfg.sales_team,
      contact_person: contact_name || 'WhatsApp User',
      email: email || '',
      phone: phone || phoneNumber,
      mobile: phoneNumber,
      lead_category: 'warm',
      party_types: ['Shipper'],
      shipment_type: shipment_type || 'Import',
      cargo_type: cargo_type || '',
      cargo_description: cargo_description || '',
      nature_of_business: 'Logistics',
      remarks: `WhatsApp Lead — Company: ${company || 'N/A'}`,
      description: `Submitted via WhatsApp bot by ${contact_name}\nPhone: ${phoneNumber}\nEmail: ${email}\nCompany: ${company || 'N/A'}\n\n${modeDetails}`,
      ...modeFields,
    });

    if (!leadResult?.success) {
      logger.error(`[OdooIntegration] Lead creation failed: ${JSON.stringify(leadResult)}`);
      return res.status(200).json({
        success: false,
        error: leadResult?.error || 'Lead creation failed in Odoo',
      });
    }

    const { lead_id, lead_no, prospect_id } = leadResult;
    logger.info(`[OdooIntegration] Lead created: ${lead_no} (ID: ${lead_id}), Prospect: ${prospect_id}`);

    return res.status(200).json({
      success: true,
      lead_id,
      lead_no,
      prospect_id,
    });
  } catch (error) {
    logger.error(`[OdooIntegration] Error: ${error.message}`);
    return res.status(200).json({ success: false, error: error.message });
  }
};
