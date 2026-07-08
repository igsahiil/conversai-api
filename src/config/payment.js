export const paymentConfig = {
  provider: 'razorpay',
  defaultCurrency: process.env.DEFAULT_PAYMENT_CURRENCY || 'INR',
  orderReceiptPrefix: process.env.RAZORPAY_RECEIPT_PREFIX || 'conversai_signup',
  checkoutThemeColor: process.env.RAZORPAY_CHECKOUT_THEME || '#047857',
};

export default paymentConfig;
