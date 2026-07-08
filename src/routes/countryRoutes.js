import express from 'express';
import { listActiveCountries } from '../controllers/countryController.js';

const router = express.Router();

router.get('/active', listActiveCountries);

export default router;
