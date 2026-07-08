import express from 'express';
import {
  getPlans,
  getPlan,
  getPublicPaymentMethods,
  createRazorpayOrder,
  createPlan,
  updatePlan,
  deletePlan,
  getMySubscription,
  getMyInvoices,
  createSubscription,
  changePlan,
  cancelSubscription,
  renewSubscription,
  addPayment,
  getSubscriptionUsage,
  getAllSubscriptions,
  getSubscriptionStats,
} from '../controllers/subscriptionController.js';
import { protectOrApiKey, authorize } from '../middleware/auth.js';
import {
  createPlanValidator,
  updatePlanValidator,
  createSubscriptionValidator,
  createRazorpayOrderValidator,
  changePlanValidator,
  addPaymentValidator,
  idParamValidator,
  paginationValidator,
  validate,
} from '../middleware/validator.js';

const router = express.Router();

// Public routes - Plans
router.get('/plans', getPlans);
router.get('/payment-methods', getPublicPaymentMethods);
router.get('/plans/:id', idParamValidator, validate, getPlan);
router.post('/razorpay/order', createRazorpayOrderValidator, validate, createRazorpayOrder);

// Protected routes
router.use(protectOrApiKey);

// User subscription routes
router.get('/my-subscription', getMySubscription);
router.get('/my-invoices', getMyInvoices);
router.post('/', createSubscriptionValidator, validate, createSubscription);
router.put('/:id/change-plan', idParamValidator, changePlanValidator, validate, changePlan);
router.put('/:id/cancel', idParamValidator, validate, cancelSubscription);
router.put('/:id/renew', idParamValidator, validate, renewSubscription);
router.post('/:id/payment', idParamValidator, addPaymentValidator, validate, addPayment);
router.get('/:id/usage', idParamValidator, validate, getSubscriptionUsage);

// Admin routes
router.get('/', authorize('super-admin'), paginationValidator, validate, getAllSubscriptions);
router.get('/stats', authorize('super-admin'), getSubscriptionStats);
router.post('/plans', authorize('super-admin'), createPlanValidator, validate, createPlan);
router.put('/plans/:id', authorize('super-admin'), idParamValidator, updatePlanValidator, validate, updatePlan);
router.delete('/plans/:id', authorize('super-admin'), idParamValidator, validate, deletePlan);

export default router;
