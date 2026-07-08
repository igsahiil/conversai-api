import express from 'express';
import {
  getClients,
  getClient,
  getClientByUserId,
  createClient,
  updateClient,
  deleteClient,
  getClientUsage,
  resetClientUsage,
} from '../controllers/clientController.js';
import { protectOrApiKey, authorize } from '../middleware/auth.js';
import {
  createClientValidator,
  updateClientValidator,
  idParamValidator,
  paginationValidator,
  validate,
} from '../middleware/validator.js';

const router = express.Router();

router.use(protectOrApiKey);

router
  .route('/')
  .get(paginationValidator, validate, getClients)
  .post(createClientValidator, validate, createClient);

router.get('/user/:id', idParamValidator, validate, getClientByUserId);
router.get('/:id/usage', idParamValidator, validate, getClientUsage);
router.post(
  '/:id/reset-usage',
  idParamValidator,
  validate,
  resetClientUsage
);

router
  .route('/:id')
  .get(idParamValidator, validate, getClient)
  .put(idParamValidator, updateClientValidator, validate, updateClient)
  .delete(idParamValidator, validate, deleteClient);

export default router;
