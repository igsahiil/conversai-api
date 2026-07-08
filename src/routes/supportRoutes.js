import express from 'express';
import { protectOrApiKey } from '../middleware/auth.js';
import {
  addClientReply,
  createSupportRequest,
  getMySupportRequest,
  getSupportAvailability,
  getSupportContent,
  listMySupportRequests,
} from '../controllers/supportController.js';

const router = express.Router();

router.use(protectOrApiKey);

router.get('/content', getSupportContent);
router.get('/availability', getSupportAvailability);
router.route('/requests').get(listMySupportRequests).post(createSupportRequest);
router.route('/requests/:id').get(getMySupportRequest);
router.post('/requests/:id/replies', addClientReply);

export default router;
