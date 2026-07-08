import express from 'express';
import { protectOrApiKey, authorize } from '../middleware/auth.js';
import * as controller from '../controllers/systemAdminController.js';
import * as announcementController from '../controllers/systemAnnouncementController.js';
import * as countryController from '../controllers/countryController.js';
import * as supportController from '../controllers/supportController.js';
import * as walletController from '../controllers/walletController.js';
import * as contactRequestController from '../controllers/contactRequestController.js';

const router = express.Router();

router.use(protectOrApiKey);
router.use(authorize('super-admin'));

router.get('/overview', controller.getOverview);
router.get('/activity', controller.getActivity);
router.post('/billing/run-renewals', controller.runRenewals);

router.route('/announcements')
  .get(announcementController.listAnnouncements)
  .post(announcementController.createAnnouncement);
router.route('/announcements/:id')
  .put(announcementController.updateAnnouncement)
  .delete(announcementController.archiveAnnouncement);
router.put('/announcements/:id/archive', announcementController.archiveAnnouncement);

// Pending offline approval routes
router.get('/wallet/pending-recharges', walletController.getPendingRecharges);
router.post('/wallet/recharges/:id/approve', walletController.approveRecharge);
router.post('/wallet/recharges/:id/reject', walletController.rejectRecharge);
router.get('/subscriptions/pending-payments', controller.listPendingSubscriptionPayments);
router.post('/subscriptions/payments/:id/approve', controller.approveSubscriptionPayment);
router.post('/subscriptions/payments/:id/reject', controller.rejectSubscriptionPayment);

router.route('/clients')
  .get(controller.listClients)
  .post(controller.createClient);
router.post('/clients/bulk-action', controller.clientsBulkAction);
router.route('/clients/:id')
  .get(controller.getClientDetail)
  .put(controller.updateClient)
  .delete(controller.archiveClient);
router.post('/clients/:id/:action(activate|suspend)', controller.setClientStatus);
router.get('/clients/:id/payment-methods', controller.listPaymentMethods);
router.post('/clients/:id/payment-methods', controller.createPaymentMethod);

router.route('/users')
  .get(controller.listUsers)
  .post(controller.createUser);
router.post('/users/bulk-action', controller.usersBulkAction);
router.put('/users/:id', controller.updateUser);
router.post('/users/:id/suspend', controller.suspendUser);

router.route('/plans')
  .get(controller.listPlans)
  .post(controller.createPlan);
router.route('/plans/:id')
  .put(controller.updatePlan)
  .delete(controller.deletePlan);

router.route('/subscriptions')
  .get(controller.listSubscriptions)
  .post(controller.createSubscription);
router.route('/subscriptions/:id')
  .get(controller.getSubscription)
  .put(controller.updateSubscription);
router.post('/subscriptions/:id/change-plan', controller.changeSubscriptionPlan);
router.post('/subscriptions/:id/trial', controller.updateTrial);
router.post('/subscriptions/:id/cancel', controller.cancelSubscription);
router.post('/subscriptions/:id/renew', controller.renewSubscription);
router.post('/subscriptions/:id/payment', controller.addSubscriptionPayment);

router.get('/payment-providers', controller.listPaymentProviders);
router.put('/payment-providers/:provider', controller.updatePaymentProvider);
router.get('/payment-methods', controller.listAllPaymentMethods);
router.post('/payment-methods/bulk-action', controller.paymentMethodsBulkAction);
router.put('/payment-methods/:id', controller.updatePaymentMethod);
router.delete('/payment-methods/:id', controller.deletePaymentMethod);

router.get('/invoices', controller.listInvoices);
router.post('/invoices/bulk-action', controller.invoicesBulkAction);
router.post('/invoices/:id/retry', controller.retryInvoice);
router.post('/invoices/:id/mark-paid', controller.markInvoicePaidController);
router.post('/invoices/:id/refund', controller.refundInvoice);

router.get('/configs', controller.getConfigs);
router.put('/configs/:id', controller.updateConfig);
router.get('/audit-logs', controller.getAuditLogs);

router.get('/countries', countryController.adminListCountries);
router.post('/countries/bulk-action', countryController.adminCountriesBulkAction);
router.put('/countries/:id', countryController.adminUpdateCountry);

router.get('/support/content', supportController.adminListSupportContent);
router.post('/support/content/:type(categories|articles|preset-replies)', supportController.adminCreateContent);
router.put('/support/content/:type(categories|articles|preset-replies)/:id', supportController.adminUpdateContent);
router.delete('/support/content/:type(categories|articles|preset-replies)/:id', supportController.adminDeleteContent);
router.get('/support/requests', supportController.adminListRequests);
router.get('/support/requests/:id', supportController.adminGetRequest);
router.put('/support/requests/:id', supportController.adminUpdateRequest);
router.post('/support/requests/:id/replies', supportController.adminReplyToRequest);
router.get('/support/availability', supportController.adminGetAvailability);
router.put('/support/availability', supportController.adminUpdateAvailability);
router.delete('/support/availability/clients/:clientId', supportController.adminDeleteAvailabilityOverride);
router.get('/support/assignable-users', supportController.adminListAssignableUsers);

// Public contact requests (admin view)
router.route('/contact-requests')
  .get(contactRequestController.listContactRequests);
router.route('/contact-requests/:id')
  .put(contactRequestController.updateContactRequest)
  .delete(contactRequestController.deleteContactRequest);

export default router;
