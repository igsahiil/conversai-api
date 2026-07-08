import mongoose from 'mongoose';
import VisualBotFlow from '../models/VisualBotFlow.js';
import FlowSession from '../models/FlowSession.js';
import User from '../models/User.js';
import Client from '../models/Client.js';
import logger from '../utils/logger.js';
import dotenv from 'dotenv';

dotenv.config();

const BASE_URL = process.env.BASE_URL || `http://localhost:${process.env.PORT || 5000}`;
const ODOO_WEBHOOK_URL = `${BASE_URL}/api/v1/integrations/odoo/create-lead`;

async function seedWorldFreightFlow() {
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    logger.info('Connected to MongoDB');

    // Get clientId from CLI arg or env var
    const clientId = process.argv[2] || process.env.SEED_CLIENT_ID;
    if (!clientId) {
      logger.error('Please provide clientId as argument: node seedWorldFreightFlow.js <clientId>');
      process.exit(1);
    }

    const client = await Client.findById(clientId);
    if (!client) {
      logger.error(`Client not found: ${clientId}`);
      process.exit(1);
    }

    // Get a user for metadata
    const user = await User.findOne({ clientId });
    const createdBy = user?._id || new mongoose.Types.ObjectId();

    // Remove existing flow with same name for this client
    await VisualBotFlow.deleteOne({ clientId, name: 'WorldFreight ERP Quotation' });
    logger.info('Removed any existing WorldFreight flow');

    const flow = await VisualBotFlow.create({
      clientId,
      name: 'WorldFreight ERP Quotation',
      description: 'WhatsApp flow to collect freight quotation requests and submit to Odoo',
      status: 'published',
      version: 1,
      trigger: {
        type: 'keyword',
        keywords: ['hi', 'hello', 'hey', 'start', 'quote', 'freight'],
      },
      settings: {
        isActive: true,
        priority: 10,
        sessionTimeout: 30,
        allowRestart: true,
      },
      metadata: {
        createdBy,
        publishedAt: new Date(),
        publishedBy: createdBy,
        tags: ['odoo', 'freight', 'quotation'],
        category: 'crm',
      },
      analytics: {
        totalExecutions: 0,
        completedExecutions: 0,
        abandonedExecutions: 0,
        averageCompletionTime: 0,
      },
      flowData: {
        startNode: 'msg_welcome',
        nodes: new Map([

          // ── Welcome & Language ─────────────────────────────────────────────
          ['msg_welcome', {
            id: 'msg_welcome', type: 'message', position: { x: 200, y: 100 },
            data: { text: '🌍 *Welcome to WorldFreight ERP!*\n\nYour trusted partner for global logistics & freight solutions.\n\nPlease select your preferred language:' },
            next: 'btn_language',
          }],
          ['btn_language', {
            id: 'btn_language', type: 'buttons', position: { x: 200, y: 280 },
            data: { text: '🌐 Select Language:', variableName: 'language',
              options: [{ id: 'opt_en', label: '🇬🇧 English', next: 'msg_lang_confirm' }] },
          }],
          ['msg_lang_confirm', {
            id: 'msg_lang_confirm', type: 'message', position: { x: 200, y: 450 },
            data: { text: 'Great! Let\'s proceed in *English* 🇬🇧\n\nHow can we assist you today?' },
            next: 'btn_main_menu',
          }],
          ['btn_main_menu', {
            id: 'btn_main_menu', type: 'buttons', position: { x: 200, y: 620 },
            data: { text: '📋 *Main Menu* — Please select an option:', variableName: 'main_choice',
              options: [
                { id: 'opt_quote',   label: '📦 Get a Quotation',  next: 'input_name' },
                { id: 'opt_support', label: '🛠️ Support Request',  next: 'msg_support_intro' },
                { id: 'opt_exit',    label: '❌ Exit',              next: 'msg_goodbye' },
              ] },
          }],
          ['msg_goodbye', {
            id: 'msg_goodbye', type: 'message', position: { x: 700, y: 800 },
            data: { text: '👋 *Thank you for contacting WorldFreight ERP!*\n\nWe\'re here whenever you need us.\n\nHave a great day! 🌍' },
            next: 'end_no',
          }],
          ['end_no', { id: 'end_no', type: 'end', position: { x: 700, y: 970 }, data: {} }],

          // ─────────────────────────────────────────────────────────────────
          // SUPPORT FLOW
          // ─────────────────────────────────────────────────────────────────
          ['msg_support_intro', {
            id: 'msg_support_intro', type: 'message', position: { x: 1400, y: 620 },
            data: { text: '🛠️ *Support Centre*\n\nWe\'re here to help! Please choose the type of support you need:' },
            next: 'btn_support_category',
          }],
          ['btn_support_category', {
            id: 'btn_support_category', type: 'buttons', position: { x: 1400, y: 800 },
            data: { text: '📋 *How can we help you?*', variableName: 'support_type',
              options: [
                { id: 'sup_track',    label: '📦 Track Shipment',     next: 'input_track_ref' },
                { id: 'sup_docs',     label: '📄 Document Request',   next: 'btn_doc_type' },
                { id: 'sup_complaint',label: '⚠️ File a Complaint',   next: 'btn_complaint_type' },
                { id: 'sup_agent',    label: '💬 Talk to an Agent',   next: 'msg_agent_info' },
              ] },
          }],
          ['btn_support_category2', {
            id: 'btn_support_category2', type: 'buttons', position: { x: 1400, y: 980 },
            data: { text: '📋 *More options:*', variableName: 'support_type2',
              options: [
                { id: 'sup_info',  label: '📚 Freight Information',  next: 'btn_info_topic' },
                { id: 'sup_exit',  label: '❌ Exit',                 next: 'msg_goodbye' },
              ] },
          }],

          // ── Track Shipment ─────────────────────────────────────────────────
          ['input_track_ref', {
            id: 'input_track_ref', type: 'input', position: { x: 1400, y: 1160 },
            data: { ask: '🔍 Please enter your *Shipment Reference / Job Number / BL Number*:', variableName: 'track_ref' },
            next: 'msg_track_confirm',
          }],
          ['msg_track_confirm', {
            id: 'msg_track_confirm', type: 'message', position: { x: 1400, y: 1330 },
            data: { text: '✅ *Tracking Request Received!*\n\n📋 Reference: *{track_ref}*\n\nOur operations team will check the latest status of your shipment and update you within *2 hours* during business hours (Mon-Sat, 9AM–6PM).\n\nFor urgent queries, call our 24/7 helpline 📞' },
            next: 'btn_after_support',
          }],

          // ── Document Request ───────────────────────────────────────────────
          ['btn_doc_type', {
            id: 'btn_doc_type', type: 'buttons', position: { x: 1900, y: 1160 },
            data: { text: '📄 Which document do you need?', variableName: 'doc_type',
              options: [
                { id: 'doc_bl',      label: '📋 Bill of Lading Copy',    next: 'input_doc_ref' },
                { id: 'doc_awb',     label: '✈️ Airway Bill (AWB)',       next: 'input_doc_ref' },
                { id: 'doc_invoice', label: '🧾 Commercial Invoice',      next: 'input_doc_ref' },
                { id: 'doc_pack',    label: '📦 Packing List',            next: 'input_doc_ref' },
              ] },
          }],
          ['btn_doc_type2', {
            id: 'btn_doc_type2', type: 'buttons', position: { x: 1900, y: 1340 },
            data: { text: '📄 More document types:', variableName: 'doc_type2',
              options: [
                { id: 'doc_coo',   label: '🏅 Certificate of Origin', next: 'input_doc_ref' },
                { id: 'doc_other', label: '📎 Other Document',         next: 'input_doc_ref' },
              ] },
          }],
          ['input_doc_ref', {
            id: 'input_doc_ref', type: 'input', position: { x: 1900, y: 1520 },
            data: { ask: '🔢 Please enter your *Job Number / Shipment Reference* for this document request:', variableName: 'doc_ref' },
            next: 'msg_doc_submitted',
          }],
          ['msg_doc_submitted', {
            id: 'msg_doc_submitted', type: 'message', position: { x: 1900, y: 1690 },
            data: { text: '✅ *Document Request Submitted!*\n\n📄 Document: *{doc_type}*\n📋 Reference: *{doc_ref}*\n\nYour document will be sent to your registered email within *2–4 business hours*.\n\nFor urgent requests, mention "URGENT" to your agent. 💼' },
            next: 'btn_after_support',
          }],

          // ── Complaint / Claim ──────────────────────────────────────────────
          ['btn_complaint_type', {
            id: 'btn_complaint_type', type: 'buttons', position: { x: 2400, y: 1160 },
            data: { text: '⚠️ What type of issue are you facing?', variableName: 'complaint_type',
              options: [
                { id: 'cmp_delay',   label: '⏰ Delivery Delay',      next: 'input_complaint_detail' },
                { id: 'cmp_damage',  label: '📦 Cargo Damage',         next: 'input_complaint_detail' },
                { id: 'cmp_wrong',   label: '🔄 Wrong Delivery',       next: 'input_complaint_detail' },
                { id: 'cmp_invoice', label: '🧾 Invoice / Overcharge', next: 'input_complaint_detail' },
              ] },
          }],
          ['btn_complaint_type2', {
            id: 'btn_complaint_type2', type: 'buttons', position: { x: 2400, y: 1340 },
            data: { text: '⚠️ More complaint types:', variableName: 'complaint_type2',
              options: [
                { id: 'cmp_lost',  label: '🔍 Lost Shipment',  next: 'input_complaint_detail' },
                { id: 'cmp_other', label: '💬 Other Issue',     next: 'input_complaint_detail' },
              ] },
          }],
          ['input_complaint_detail', {
            id: 'input_complaint_detail', type: 'input', position: { x: 2400, y: 1520 },
            data: { ask: '📝 Please describe your issue in detail (include shipment reference, dates, and any other relevant information):', variableName: 'complaint_detail' },
            next: 'msg_complaint_submitted',
          }],
          ['msg_complaint_submitted', {
            id: 'msg_complaint_submitted', type: 'message', position: { x: 2400, y: 1690 },
            data: { text: '✅ *Complaint Registered!*\n\n⚠️ Issue: *{complaint_type}*\n🆔 Your Ticket: *WF-COMP-{track_ref}*\n\nOur customer service team will investigate and respond within *24–48 hours*.\n\nFor urgent cases (lost/damaged cargo), we escalate immediately. Thank you for your patience. 🙏' },
            next: 'btn_after_support',
          }],

          // ── Talk to Agent ──────────────────────────────────────────────────
          ['msg_agent_info', {
            id: 'msg_agent_info', type: 'message', position: { x: 2900, y: 1160 },
            data: { text: '💬 *Connect with an Agent*\n\n👨‍💼 Our freight experts are available:\n📅 *Mon–Sat:* 9:00 AM – 6:00 PM\n📅 *Emergencies:* 24/7 on-call\n\n📞 *Sales:* +91-XXXXXXXXXX\n📞 *Operations:* +91-XXXXXXXXXX\n📧 *Email:* support@worldfreight.com\n🌐 *Portal:* www.worldfreight.com\n\nAlternatively, leave your details and we\'ll call you back within *30 minutes* 📲' },
            next: 'btn_agent_callback',
          }],
          ['btn_agent_callback', {
            id: 'btn_agent_callback', type: 'buttons', position: { x: 2900, y: 1330 },
            data: { text: '📞 Would you like us to call you back?', variableName: 'callback_choice',
              options: [
                { id: 'cb_yes', label: '✅ Yes, call me back', next: 'input_callback_time' },
                { id: 'cb_no',  label: '❌ No, thank you',    next: 'btn_after_support' },
              ] },
          }],
          ['input_callback_time', {
            id: 'input_callback_time', type: 'input', position: { x: 2900, y: 1500 },
            data: { ask: '⏰ What is the best time to call you? (e.g. Today 3PM, Tomorrow Morning):', variableName: 'callback_time' },
            next: 'msg_callback_confirm',
          }],
          ['msg_callback_confirm', {
            id: 'msg_callback_confirm', type: 'message', position: { x: 2900, y: 1670 },
            data: { text: '✅ *Callback Scheduled!*\n\n📞 We will call you at your registered number at *{callback_time}*.\n\nIf you\'d like to change the time, please send "CALLBACK" to restart this request. 😊' },
            next: 'btn_after_support',
          }],

          // ── Freight Information ────────────────────────────────────────────
          ['btn_info_topic', {
            id: 'btn_info_topic', type: 'buttons', position: { x: 3400, y: 1160 },
            data: { text: '📚 *Freight Information* — Select a topic:', variableName: 'info_topic',
              options: [
                { id: 'info_customs',   label: '🛃 Customs Clearance',  next: 'msg_info_customs' },
                { id: 'info_port',      label: '⚓ Port Charges',        next: 'msg_info_port' },
                { id: 'info_incoterms', label: '📋 Incoterms Guide',     next: 'msg_info_incoterms' },
                { id: 'info_transit',   label: '⏱️ Transit Times',       next: 'msg_info_transit' },
              ] },
          }],
          ['btn_info_topic2', {
            id: 'btn_info_topic2', type: 'buttons', position: { x: 3400, y: 1340 },
            data: { text: '📚 More topics:', variableName: 'info_topic2',
              options: [
                { id: 'info_dg',   label: '⚠️ Dangerous Goods',   next: 'msg_info_dg' },
                { id: 'info_back', label: '🔙 Back to Menu',       next: 'btn_support_category' },
              ] },
          }],
          ['msg_info_customs', {
            id: 'msg_info_customs', type: 'message', position: { x: 3400, y: 1520 },
            data: { text: '🛃 *Customs Clearance Guide*\n\n📄 *Required Documents:*\n• Bill of Lading / AWB\n• Commercial Invoice\n• Packing List\n• Certificate of Origin (if required)\n• Import/Export License (if applicable)\n\n⏱️ *Typical Clearance Time:* 1–3 working days\n\n💡 *Tips:*\n• Ensure HS codes are accurate to avoid delays\n• Pre-lodge documents before vessel arrival\n• Duties & taxes are payable before release\n\nOur customs team handles the entire process! 🙌' },
            next: 'btn_after_support',
          }],
          ['msg_info_port', {
            id: 'msg_info_port', type: 'message', position: { x: 3900, y: 1520 },
            data: { text: '⚓ *Port Charges & Fees*\n\n💰 *Common charges to expect:*\n• Terminal Handling Charges (THC)\n• Documentation / B/L fees\n• Port Security Surcharge (PSS)\n• Demurrage (container held beyond free days)\n• Detention (container not returned in time)\n• Port Congestion Surcharge (seasonal)\n\n📅 *Free Days:* Typically 3–7 days at destination\n\n⚠️ *Avoid extra costs:* Clear customs promptly and return empty containers on time.\n\nAll charges will be itemized in your quotation. 📊' },
            next: 'btn_after_support',
          }],
          ['msg_info_incoterms', {
            id: 'msg_info_incoterms', type: 'message', position: { x: 4400, y: 1520 },
            data: { text: '📋 *Incoterms Quick Guide*\n\n🏭 *EXW — Ex Works*\nBuyer bears all costs/risks from seller\'s door\n\n🚢 *FOB — Free On Board*\nSeller loads on vessel; buyer takes risk from port\n\n📦 *CIF — Cost, Insurance & Freight*\nSeller pays freight + insurance to destination port\n\n🏠 *DDP — Delivered Duty Paid*\nSeller delivers to buyer\'s door, all costs paid\n\n📍 *DAP — Delivered At Place*\nSeller delivers to named destination, buyer pays import\n\n💡 *Best for importers:* CIF or DDP\n💡 *Best for exporters:* FOB or EXW' },
            next: 'btn_after_support',
          }],
          ['msg_info_transit', {
            id: 'msg_info_transit', type: 'message', position: { x: 4900, y: 1520 },
            data: { text: '⏱️ *Estimated Transit Times*\n\n🚢 *Sea Freight:*\n• India ↔ UAE / Gulf: 8–12 days\n• India ↔ UK / Europe: 18–25 days\n• India ↔ USA (East): 25–30 days\n• India ↔ China: 10–15 days\n• India ↔ Australia: 18–22 days\n\n✈️ *Air Freight:*\n• India ↔ UAE: 1–2 days\n• India ↔ UK / Europe: 2–3 days\n• India ↔ USA: 3–4 days\n\n🚛 *Road Freight:*\n• India ↔ Nepal/Bhutan: 3–5 days\n• India ↔ Bangladesh: 5–7 days\n\n⚠️ Actual times vary with customs & routing.' },
            next: 'btn_after_support',
          }],
          ['msg_info_dg', {
            id: 'msg_info_dg', type: 'message', position: { x: 5400, y: 1520 },
            data: { text: '⚠️ *Dangerous Goods (DG) Handling*\n\nWe handle *IATA / IMDG / ADR* compliant DG shipments:\n\n🔴 *Classes we handle:*\n• Class 1–9 hazardous materials\n• Lithium batteries (PI 965–970)\n• Chemical compounds & reagents\n• Flammables, oxidizers & corrosives\n• Toxic & infectious substances\n\n📄 *Required documents:*\n• Material Safety Data Sheet (MSDS/SDS)\n• DG Declaration / Shipper\'s Declaration\n• Proper UN-certified packaging\n• Emergency contact information\n\n💡 Non-compliance leads to shipment rejection or heavy fines.\n\nContact our *DG Specialist* for a tailored solution! 🧪' },
            next: 'btn_after_support',
          }],

          // ── After Support / Restart ────────────────────────────────────────
          ['btn_after_support', {
            id: 'btn_after_support', type: 'buttons', position: { x: 1400, y: 2100 },
            data: { text: '✅ Is there anything else we can help you with?', variableName: 'after_support_choice',
              options: [
                { id: 'as_quote',   label: '📦 Get a Quotation',  next: 'input_name' },
                { id: 'as_support', label: '🛠️ Support Menu',     next: 'btn_support_category' },
                { id: 'as_exit',    label: '❌ Exit',              next: 'msg_goodbye' },
              ] },
          }],

          // ── Contact Info ───────────────────────────────────────────────────
          ['input_name', {
            id: 'input_name', type: 'input', position: { x: 200, y: 800 },
            data: { ask: '👤 Please enter your *Full Name*:', variableName: 'contact_name' },
            next: 'input_phone',
          }],
          ['input_phone', {
            id: 'input_phone', type: 'input', position: { x: 200, y: 970 },
            data: { ask: '📞 Please enter your *Phone Number* (with country code, e.g. +971501234567):', variableName: 'phone' },
            next: 'input_email',
          }],
          ['input_email', {
            id: 'input_email', type: 'input', position: { x: 200, y: 1140 },
            data: { ask: '📧 Please enter your *Email Address*:', variableName: 'email' },
            next: 'input_company',
          }],
          ['input_company', {
            id: 'input_company', type: 'input', position: { x: 200, y: 1310 },
            data: { ask: '🏢 Please enter your *Company Name*:', variableName: 'company' },
            next: 'btn_shipment_mode',
          }],

          // ── Shipment & Transport Mode ──────────────────────────────────────
          ['btn_shipment_mode', {
            id: 'btn_shipment_mode', type: 'buttons', position: { x: 200, y: 1480 },
            data: { text: '🚢 Select *Shipment Mode*:', variableName: 'shipment_type',
              options: [
                { id: 'opt_import', label: 'Import', next: 'btn_transport_mode' },
                { id: 'opt_export', label: 'Export', next: 'btn_transport_mode' },
              ] },
          }],
          ['btn_transport_mode', {
            id: 'btn_transport_mode', type: 'buttons', position: { x: 200, y: 1650 },
            data: { text: '🚛 Select *Transport Mode*:', variableName: 'transport_mode',
              options: [
                { id: 'opt_sea',  label: '🚢 SEA',  next: 'btn_sea_cargo' },
                { id: 'opt_air',  label: '✈️ AIR',  next: 'input_air_origin_country' },
                { id: 'opt_road', label: '🚛 ROAD', next: 'input_road_pickup_country' },
              ] },
          }],

          // ── SEA BRANCH ─────────────────────────────────────────────────────
          ['btn_sea_cargo', {
            id: 'btn_sea_cargo', type: 'buttons', position: { x: 200, y: 1820 },
            data: { text: '🌊 Select *Sea Freight Type*:', variableName: 'cargo_type',
              options: [
                { id: 'opt_fcl',  label: 'FCL',        next: 'input_sea_origin_port' },
                { id: 'opt_lcl',  label: 'LCL',        next: 'input_sea_origin_port' },
                { id: 'opt_bulk', label: 'Bulk Cargo',  next: 'input_sea_origin_port' },
              ] },
          }],
          ['input_sea_origin_port', {
            id: 'input_sea_origin_port', type: 'input', position: { x: 200, y: 1990 },
            data: { ask: '⚓ Please enter *Origin Port* (e.g. Mumbai JNPT, Chennai):', variableName: 'sea_origin_port' },
            next: 'input_sea_dest_port',
          }],
          ['input_sea_dest_port', {
            id: 'input_sea_dest_port', type: 'input', position: { x: 200, y: 2160 },
            data: { ask: '⚓ Please enter *Destination Port* (e.g. Dubai Jebel Ali, Singapore):', variableName: 'sea_dest_port' },
            next: 'input_cargo_desc',
          }],

          // ── AIR BRANCH ─────────────────────────────────────────────────────
          ['input_air_origin_country', {
            id: 'input_air_origin_country', type: 'input', position: { x: 700, y: 1820 },
            data: { ask: '🌍 *Air Freight* — Enter *Origin Country*:', variableName: 'air_origin_country' },
            next: 'input_air_dest_country',
          }],
          ['input_air_dest_country', {
            id: 'input_air_dest_country', type: 'input', position: { x: 700, y: 1990 },
            data: { ask: '🌍 Enter *Destination Country*:', variableName: 'air_dest_country' },
            next: 'input_air_origin_airport',
          }],
          ['input_air_origin_airport', {
            id: 'input_air_origin_airport', type: 'input', position: { x: 700, y: 2160 },
            data: { ask: '✈️ Enter *Origin Airport* (e.g. BOM - Mumbai, DEL - Delhi):', variableName: 'air_origin_airport' },
            next: 'input_air_dest_airport',
          }],
          ['input_air_dest_airport', {
            id: 'input_air_dest_airport', type: 'input', position: { x: 700, y: 2330 },
            data: { ask: '✈️ Enter *Destination Airport* (e.g. DXB - Dubai, SIN - Singapore):', variableName: 'air_dest_airport' },
            next: 'input_cargo_desc',
          }],

          // ── ROAD BRANCH ────────────────────────────────────────────────────
          ['input_road_pickup_country', {
            id: 'input_road_pickup_country', type: 'input', position: { x: 1200, y: 1820 },
            data: { ask: '🛣️ *Road Freight* — Enter *Pickup Country*:', variableName: 'road_pickup_country' },
            next: 'btn_road_pickup_type',
          }],
          ['btn_road_pickup_type', {
            id: 'btn_road_pickup_type', type: 'buttons', position: { x: 1200, y: 1990 },
            data: { text: '� Select *Pickup Location Type*:', variableName: 'road_pickup_type',
              options: [
                { id: 'opt_door',      label: 'Door to Door', next: 'input_road_delivery_country' },
                { id: 'opt_warehouse', label: 'Warehouse',    next: 'input_road_delivery_country' },
                { id: 'opt_port',      label: 'Port',         next: 'input_road_delivery_country' },
              ] },
          }],
          ['input_road_delivery_country', {
            id: 'input_road_delivery_country', type: 'input', position: { x: 1200, y: 2160 },
            data: { ask: '🌍 Enter *Delivery Country*:', variableName: 'road_delivery_country' },
            next: 'btn_road_delivery_type',
          }],
          ['btn_road_delivery_type', {
            id: 'btn_road_delivery_type', type: 'buttons', position: { x: 1200, y: 2330 },
            data: { text: '📍 Select *Delivery Location Type*:', variableName: 'road_delivery_type',
              options: [
                { id: 'opt_door2',      label: 'Door to Door', next: 'input_road_pickup_location' },
                { id: 'opt_warehouse2', label: 'Warehouse',    next: 'input_road_pickup_location' },
                { id: 'opt_port2',      label: 'Port',         next: 'input_road_pickup_location' },
              ] },
          }],
          ['input_road_pickup_location', {
            id: 'input_road_pickup_location', type: 'input', position: { x: 1200, y: 2500 },
            data: { ask: '📌 Enter *Pickup Location* (address / city):', variableName: 'road_pickup_location' },
            next: 'input_road_delivery_location',
          }],
          ['input_road_delivery_location', {
            id: 'input_road_delivery_location', type: 'input', position: { x: 1200, y: 2670 },
            data: { ask: '📌 Enter *Delivery Location* (address / city):', variableName: 'road_delivery_location' },
            next: 'input_cargo_desc',
          }],

          // ── Common Ending ──────────────────────────────────────────────────
          ['input_cargo_desc', {
            id: 'input_cargo_desc', type: 'input', position: { x: 200, y: 2840 },
            data: { ask: '📦 Describe your *Cargo / Goods* (type, weight, dimensions if known):', variableName: 'cargo_description' },
            next: 'webhook_odoo',
          }],
          ['webhook_odoo', {
            id: 'webhook_odoo', type: 'webhook', position: { x: 200, y: 3010 },
            data: { url: ODOO_WEBHOOK_URL, method: 'POST' },
            next: 'msg_confirmation',
          }],
          ['msg_confirmation', {
            id: 'msg_confirmation', type: 'message', position: { x: 200, y: 3180 },
            data: {
              text: '✅ *Thank you for submitting your request!*\n\nHere\'s a summary:\n\n👤 *Name:* {contact_name}\n📧 *Email:* {email}\n🏢 *Company:* {company}\n🚢 *Shipment:* {shipment_type}\n🚛 *Transport:* {transport_mode}\n📦 *Cargo:* {cargo_description}\n\nOur team will analyze your requirement and share the best quotation within *24 hours* ⏰\n\nThank you for choosing *WorldFreight ERP*! 🌍',
            },
            next: 'end_success',
          }],
          ['end_success', { id: 'end_success', type: 'end', position: { x: 200, y: 3350 }, data: {} }],
        ]),
        edges: [
          // ── Welcome ──────────────────────────────────────────────────────────
          { id: 'e1',  source: 'msg_welcome',             target: 'btn_language',               label: '' },
          { id: 'e2',  source: 'btn_language',             target: 'msg_lang_confirm',           label: '' },
          { id: 'e3',  source: 'msg_lang_confirm',         target: 'btn_main_menu',              label: '' },
          { id: 'e4',  source: 'btn_main_menu',            target: 'input_name',                 label: 'Quotation' },
          { id: 'e5',  source: 'btn_main_menu',            target: 'msg_support_intro',          label: 'Support' },
          { id: 'e6',  source: 'btn_main_menu',            target: 'msg_goodbye',                label: 'Exit' },
          { id: 'e7',  source: 'msg_goodbye',              target: 'end_no',                     label: '' },
          // ── Quotation flow ───────────────────────────────────────────────────
          { id: 'e8',  source: 'input_name',               target: 'input_phone',                label: '' },
          { id: 'e9',  source: 'input_phone',              target: 'input_email',                label: '' },
          { id: 'e10', source: 'input_email',              target: 'input_company',              label: '' },
          { id: 'e11', source: 'input_company',            target: 'btn_shipment_mode',          label: '' },
          { id: 'e12', source: 'btn_shipment_mode',        target: 'btn_transport_mode',         label: '' },
          { id: 'e13', source: 'btn_transport_mode',       target: 'btn_sea_cargo',              label: 'SEA' },
          { id: 'e14', source: 'btn_transport_mode',       target: 'input_air_origin_country',   label: 'AIR' },
          { id: 'e15', source: 'btn_transport_mode',       target: 'input_road_pickup_country',  label: 'ROAD' },
          { id: 'e16', source: 'btn_sea_cargo',            target: 'input_sea_origin_port',      label: '' },
          { id: 'e17', source: 'input_sea_origin_port',    target: 'input_sea_dest_port',        label: '' },
          { id: 'e18', source: 'input_sea_dest_port',      target: 'input_cargo_desc',           label: '' },
          { id: 'e19', source: 'input_air_origin_country', target: 'input_air_dest_country',     label: '' },
          { id: 'e20', source: 'input_air_dest_country',   target: 'input_air_origin_airport',   label: '' },
          { id: 'e21', source: 'input_air_origin_airport', target: 'input_air_dest_airport',     label: '' },
          { id: 'e22', source: 'input_air_dest_airport',   target: 'input_cargo_desc',           label: '' },
          { id: 'e23', source: 'input_road_pickup_country',  target: 'btn_road_pickup_type',          label: '' },
          { id: 'e24', source: 'btn_road_pickup_type',        target: 'input_road_delivery_country',   label: '' },
          { id: 'e25', source: 'input_road_delivery_country', target: 'btn_road_delivery_type',        label: '' },
          { id: 'e26', source: 'btn_road_delivery_type',      target: 'input_road_pickup_location',    label: '' },
          { id: 'e27', source: 'input_road_pickup_location',  target: 'input_road_delivery_location',  label: '' },
          { id: 'e28', source: 'input_road_delivery_location',target: 'input_cargo_desc',              label: '' },
          { id: 'e29', source: 'input_cargo_desc',         target: 'webhook_odoo',               label: '' },
          { id: 'e30', source: 'webhook_odoo',             target: 'msg_confirmation',           label: '' },
          { id: 'e31', source: 'msg_confirmation',         target: 'end_success',                label: '' },
          // ── Support flow ─────────────────────────────────────────────────────
          { id: 'e32', source: 'msg_support_intro',        target: 'btn_support_category',       label: '' },
          { id: 'e33', source: 'btn_support_category',     target: 'input_track_ref',            label: 'Track' },
          { id: 'e34', source: 'btn_support_category',     target: 'btn_doc_type',               label: 'Docs' },
          { id: 'e35', source: 'btn_support_category',     target: 'btn_complaint_type',         label: 'Complaint' },
          { id: 'e36', source: 'btn_support_category',     target: 'msg_agent_info',             label: 'Agent' },
          { id: 'e37', source: 'btn_support_category2',    target: 'btn_info_topic',             label: 'Info' },
          { id: 'e38', source: 'btn_support_category2',    target: 'msg_goodbye',                label: 'Exit' },
          // Track
          { id: 'e39', source: 'input_track_ref',          target: 'msg_track_confirm',          label: '' },
          { id: 'e40', source: 'msg_track_confirm',        target: 'btn_after_support',          label: '' },
          // Docs
          { id: 'e41', source: 'btn_doc_type',             target: 'input_doc_ref',              label: '' },
          { id: 'e42', source: 'btn_doc_type2',            target: 'input_doc_ref',              label: '' },
          { id: 'e43', source: 'input_doc_ref',            target: 'msg_doc_submitted',          label: '' },
          { id: 'e44', source: 'msg_doc_submitted',        target: 'btn_after_support',          label: '' },
          // Complaint
          { id: 'e45', source: 'btn_complaint_type',       target: 'input_complaint_detail',     label: '' },
          { id: 'e46', source: 'btn_complaint_type2',      target: 'input_complaint_detail',     label: '' },
          { id: 'e47', source: 'input_complaint_detail',   target: 'msg_complaint_submitted',    label: '' },
          { id: 'e48', source: 'msg_complaint_submitted',  target: 'btn_after_support',          label: '' },
          // Agent
          { id: 'e49', source: 'msg_agent_info',           target: 'btn_agent_callback',         label: '' },
          { id: 'e50', source: 'btn_agent_callback',       target: 'input_callback_time',        label: 'Yes' },
          { id: 'e51', source: 'btn_agent_callback',       target: 'btn_after_support',          label: 'No' },
          { id: 'e52', source: 'input_callback_time',      target: 'msg_callback_confirm',       label: '' },
          { id: 'e53', source: 'msg_callback_confirm',     target: 'btn_after_support',          label: '' },
          // Info topics
          { id: 'e54', source: 'btn_info_topic',           target: 'msg_info_customs',           label: 'Customs' },
          { id: 'e55', source: 'btn_info_topic',           target: 'msg_info_port',              label: 'Port' },
          { id: 'e56', source: 'btn_info_topic',           target: 'msg_info_incoterms',         label: 'Incoterms' },
          { id: 'e57', source: 'btn_info_topic',           target: 'msg_info_transit',           label: 'Transit' },
          { id: 'e58', source: 'btn_info_topic2',          target: 'msg_info_dg',                label: 'DG' },
          { id: 'e59', source: 'btn_info_topic2',          target: 'btn_support_category',       label: 'Back' },
          { id: 'e60', source: 'msg_info_customs',         target: 'btn_after_support',          label: '' },
          { id: 'e61', source: 'msg_info_port',            target: 'btn_after_support',          label: '' },
          { id: 'e62', source: 'msg_info_incoterms',       target: 'btn_after_support',          label: '' },
          { id: 'e63', source: 'msg_info_transit',         target: 'btn_after_support',          label: '' },
          { id: 'e64', source: 'msg_info_dg',              target: 'btn_after_support',          label: '' },
          // After support restart options
          { id: 'e65', source: 'btn_after_support',        target: 'input_name',                 label: 'Quotation' },
          { id: 'e66', source: 'btn_after_support',        target: 'btn_support_category',       label: 'Support' },
          { id: 'e67', source: 'btn_after_support',        target: 'msg_goodbye',                label: 'Exit' },
        ],
      },
    });

    // Also abandon any stale sessions for this client so new flow triggers fresh
    await FlowSession.updateMany(
      { clientId, status: 'active' },
      { status: 'abandoned', completedAt: new Date() }
    );

    logger.info(`✅ WorldFreight ERP Quotation flow created: ${flow._id}`);
    logger.info(`   Trigger keywords: ${flow.trigger.keywords.join(', ')}`);
    logger.info(`   Webhook URL: ${ODOO_WEBHOOK_URL}`);
    logger.info(`   Total nodes: ${flow.flowData.nodes.size}`);

    await mongoose.disconnect();
    logger.info('Done!');
    process.exit(0);
  } catch (error) {
    logger.error(`Seeder failed: ${error.message}`);
    logger.error(error.stack);
    process.exit(1);
  }
}

seedWorldFreightFlow();
