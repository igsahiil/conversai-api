import { getCurrencyRates } from '../services/currencyService.js';

export const getCurrencies = async (req, res, next) => {
  try {
    const data = await getCurrencyRates({ force: req.query.refresh === 'true' });
    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    next(error);
  }
};
