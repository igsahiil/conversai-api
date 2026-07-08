import VisualBotFlow from '../models/VisualBotFlow.js';
import logger from '../utils/logger.js';

/**
 * Predefined E-commerce Bot Flows
 * These flows can be seeded into the database for e-commerce stores
 */

// 1. Order Tracking Flow
export const orderTrackingFlow = {
  name: 'Order Tracking',
  description: 'Help customers track their orders',
  category: 'customer_support',
  trigger: {
    type: 'keyword',
    keywords: ['track', 'order', 'tracking', 'where is my order', 'order status'],
  },
  flowData: {
    startNode: 'welcome',
    nodes: {
      welcome: {
        id: 'welcome',
        type: 'message',
        position: { x: 100, y: 100 },
        data: {
          text: '👋 Hi! I can help you track your order.\n\nPlease provide your order number (e.g., ORD12345)',
        },
        next: 'get_order_number',
      },
      get_order_number: {
        id: 'get_order_number',
        type: 'input',
        position: { x: 100, y: 200 },
        data: {
          ask: 'Enter your order number:',
          variableName: 'order_number',
          validation: {
            type: 'regex',
            pattern: '^[A-Z0-9]{6,15}$',
          },
          errorMessage: 'Please enter a valid order number (e.g., ORD12345)',
        },
        next: 'fetch_order',
      },
      fetch_order: {
        id: 'fetch_order',
        type: 'webhook',
        position: { x: 100, y: 300 },
        data: {
          url: 'https://your-api.com/orders/track',
          method: 'POST',
          body: {
            order_number: '{{order_number}}',
          },
          responseMapping: {
            'data.status': 'order_status',
            'data.tracking_number': 'tracking_number',
            'data.estimated_delivery': 'delivery_date',
            'data.current_location': 'location',
          },
        },
        next: 'check_order_found',
      },
      check_order_found: {
        id: 'check_order_found',
        type: 'condition',
        position: { x: 100, y: 400 },
        data: {
          condition: {
            variable: 'order_status',
            operator: 'is_not_empty',
            trueNode: 'show_order_status',
            falseNode: 'order_not_found',
          },
        },
      },
      show_order_status: {
        id: 'show_order_status',
        type: 'message',
        position: { x: 100, y: 500 },
        data: {
          text: '📦 Order Status: {{order_status}}\n\n🚚 Tracking Number: {{tracking_number}}\n📍 Current Location: {{location}}\n📅 Estimated Delivery: {{delivery_date}}\n\nIs there anything else I can help you with?',
        },
        next: 'ask_more_help',
      },
      order_not_found: {
        id: 'order_not_found',
        type: 'message',
        position: { x: 300, y: 500 },
        data: {
          text: '❌ Sorry, I couldn\'t find an order with that number.\n\nPlease check your order number and try again, or contact our support team.',
        },
        next: 'ask_more_help',
      },
      ask_more_help: {
        id: 'ask_more_help',
        type: 'buttons',
        position: { x: 100, y: 600 },
        data: {
          text: 'How can I help you further?',
          options: [
            { id: 'track_another', label: 'Track Another Order', next: 'get_order_number' },
            { id: 'talk_agent', label: 'Talk to Agent', next: 'assign_agent' },
            { id: 'done', label: 'I\'m Done', next: 'end' },
          ],
        },
      },
      assign_agent: {
        id: 'assign_agent',
        type: 'assign_agent',
        position: { x: 100, y: 700 },
        data: {
          message: '👤 Connecting you to our support team. Please wait...',
        },
        next: 'end',
      },
      end: {
        id: 'end',
        type: 'end',
        position: { x: 100, y: 800 },
        data: {},
      },
    },
    edges: [
      { id: 'e1', source: 'welcome', target: 'get_order_number' },
      { id: 'e2', source: 'get_order_number', target: 'fetch_order' },
      { id: 'e3', source: 'fetch_order', target: 'check_order_found' },
      { id: 'e4', source: 'check_order_found', target: 'show_order_status', label: 'Found' },
      { id: 'e5', source: 'check_order_found', target: 'order_not_found', label: 'Not Found' },
      { id: 'e6', source: 'show_order_status', target: 'ask_more_help' },
      { id: 'e7', source: 'order_not_found', target: 'ask_more_help' },
      { id: 'e8', source: 'ask_more_help', target: 'end' },
    ],
  },
  settings: {
    isActive: false,
    priority: 10,
    sessionTimeout: 30,
    allowRestart: true,
    fallbackMessage: 'Sorry, I didn\'t understand that. Please try again.',
    errorMessage: 'Something went wrong. Please try again or contact support.',
  },
};

// 2. Product Inquiry Flow
export const productInquiryFlow = {
  name: 'Product Inquiry',
  description: 'Help customers find and learn about products',
  category: 'sales',
  trigger: {
    type: 'keyword',
    keywords: ['product', 'buy', 'shop', 'catalog', 'price', 'available'],
  },
  flowData: {
    startNode: 'welcome',
    nodes: {
      welcome: {
        id: 'welcome',
        type: 'message',
        position: { x: 100, y: 100 },
        data: {
          text: '🛍️ Welcome to our store! I can help you find the perfect product.',
        },
        next: 'category_selection',
      },
      category_selection: {
        id: 'category_selection',
        type: 'list',
        position: { x: 100, y: 200 },
        data: {
          text: 'What are you looking for?',
          buttonText: 'Browse Categories',
          listTitle: 'Product Categories',
          options: [
            { id: 'electronics', label: 'Electronics', description: 'Phones, Laptops, Gadgets', next: 'electronics_products' },
            { id: 'fashion', label: 'Fashion', description: 'Clothing, Shoes, Accessories', next: 'fashion_products' },
            { id: 'home', label: 'Home & Living', description: 'Furniture, Decor, Kitchen', next: 'home_products' },
            { id: 'beauty', label: 'Beauty & Health', description: 'Skincare, Makeup, Wellness', next: 'beauty_products' },
            { id: 'sports', label: 'Sports & Fitness', description: 'Equipment, Apparel, Nutrition', next: 'sports_products' },
          ],
        },
      },
      electronics_products: {
        id: 'electronics_products',
        type: 'message',
        position: { x: 100, y: 300 },
        data: {
          text: '📱 Electronics Category\n\nOur top products:\n1. iPhone 15 Pro - $999\n2. MacBook Air M2 - $1,199\n3. AirPods Pro - $249\n\nWould you like to know more about any product?',
        },
        next: 'ask_product_details',
      },
      fashion_products: {
        id: 'fashion_products',
        type: 'message',
        position: { x: 250, y: 300 },
        data: {
          text: '👗 Fashion Category\n\nOur top products:\n1. Designer Dress - $149\n2. Leather Jacket - $299\n3. Running Shoes - $89\n\nWould you like to know more about any product?',
        },
        next: 'ask_product_details',
      },
      home_products: {
        id: 'home_products',
        type: 'message',
        position: { x: 400, y: 300 },
        data: {
          text: '🏠 Home & Living Category\n\nOur top products:\n1. Sofa Set - $799\n2. Coffee Table - $199\n3. Kitchen Set - $349\n\nWould you like to know more about any product?',
        },
        next: 'ask_product_details',
      },
      beauty_products: {
        id: 'beauty_products',
        type: 'message',
        position: { x: 550, y: 300 },
        data: {
          text: '💄 Beauty & Health Category\n\nOur top products:\n1. Skincare Set - $79\n2. Makeup Kit - $129\n3. Hair Care Bundle - $59\n\nWould you like to know more about any product?',
        },
        next: 'ask_product_details',
      },
      sports_products: {
        id: 'sports_products',
        type: 'message',
        position: { x: 700, y: 300 },
        data: {
          text: '⚽ Sports & Fitness Category\n\nOur top products:\n1. Treadmill - $599\n2. Yoga Mat Set - $49\n3. Protein Powder - $39\n\nWould you like to know more about any product?',
        },
        next: 'ask_product_details',
      },
      ask_product_details: {
        id: 'ask_product_details',
        type: 'buttons',
        position: { x: 100, y: 400 },
        data: {
          text: 'What would you like to do?',
          options: [
            { id: 'get_details', label: 'Get Details', next: 'product_name_input' },
            { id: 'browse_more', label: 'Browse More', next: 'category_selection' },
            { id: 'talk_sales', label: 'Talk to Sales', next: 'assign_agent' },
          ],
        },
      },
      product_name_input: {
        id: 'product_name_input',
        type: 'input',
        position: { x: 100, y: 500 },
        data: {
          ask: 'Please type the product name you\'re interested in:',
          variableName: 'product_name',
        },
        next: 'fetch_product_details',
      },
      fetch_product_details: {
        id: 'fetch_product_details',
        type: 'webhook',
        position: { x: 100, y: 600 },
        data: {
          url: 'https://your-api.com/products/search',
          method: 'POST',
          body: {
            product_name: '{{product_name}}',
          },
          responseMapping: {
            'data.name': 'product_name',
            'data.price': 'product_price',
            'data.description': 'product_description',
            'data.stock': 'product_stock',
            'data.image_url': 'product_image',
          },
        },
        next: 'show_product_details',
      },
      show_product_details: {
        id: 'show_product_details',
        type: 'message',
        position: { x: 100, y: 700 },
        data: {
          text: '📦 {{product_name}}\n\n💰 Price: ${{product_price}}\n📝 {{product_description}}\n📊 Stock: {{product_stock}} units\n\nWould you like to place an order?',
        },
        next: 'ask_order',
      },
      ask_order: {
        id: 'ask_order',
        type: 'buttons',
        position: { x: 100, y: 800 },
        data: {
          text: 'Ready to order?',
          options: [
            { id: 'place_order', label: 'Place Order', next: 'assign_agent' },
            { id: 'browse_more', label: 'Browse More', next: 'category_selection' },
            { id: 'done', label: 'Not Now', next: 'end' },
          ],
        },
      },
      assign_agent: {
        id: 'assign_agent',
        type: 'assign_agent',
        position: { x: 100, y: 900 },
        data: {
          message: '👤 Connecting you to our sales team to complete your order...',
        },
        next: 'end',
      },
      end: {
        id: 'end',
        type: 'end',
        position: { x: 100, y: 1000 },
        data: {},
      },
    },
    edges: [],
  },
  settings: {
    isActive: false,
    priority: 8,
    sessionTimeout: 30,
    allowRestart: true,
  },
};

// 3. Return & Refund Flow
export const returnRefundFlow = {
  name: 'Return & Refund',
  description: 'Handle return and refund requests',
  category: 'customer_support',
  trigger: {
    type: 'keyword',
    keywords: ['return', 'refund', 'exchange', 'money back', 'cancel order'],
  },
  flowData: {
    startNode: 'welcome',
    nodes: {
      welcome: {
        id: 'welcome',
        type: 'message',
        position: { x: 100, y: 100 },
        data: {
          text: '🔄 I can help you with returns and refunds.\n\nOur return policy:\n✅ 30-day return window\n✅ Full refund for unused items\n✅ Free return shipping\n\nLet\'s get started!',
        },
        next: 'return_reason',
      },
      return_reason: {
        id: 'return_reason',
        type: 'list',
        position: { x: 100, y: 200 },
        data: {
          text: 'What\'s the reason for your return?',
          buttonText: 'Select Reason',
          listTitle: 'Return Reasons',
          options: [
            { id: 'wrong_item', label: 'Wrong Item', description: 'Received different product', next: 'get_order_number' },
            { id: 'damaged', label: 'Damaged', description: 'Product arrived damaged', next: 'get_order_number' },
            { id: 'not_expected', label: 'Not as Expected', description: 'Doesn\'t match description', next: 'get_order_number' },
            { id: 'changed_mind', label: 'Changed Mind', description: 'No longer need it', next: 'get_order_number' },
            { id: 'other', label: 'Other', description: 'Different reason', next: 'get_order_number' },
          ],
        },
      },
      get_order_number: {
        id: 'get_order_number',
        type: 'input',
        position: { x: 100, y: 300 },
        data: {
          ask: 'Please provide your order number:',
          variableName: 'order_number',
          validation: {
            type: 'regex',
            pattern: '^[A-Z0-9]{6,15}$',
          },
          errorMessage: 'Please enter a valid order number',
        },
        next: 'verify_order',
      },
      verify_order: {
        id: 'verify_order',
        type: 'webhook',
        position: { x: 100, y: 400 },
        data: {
          url: 'https://your-api.com/orders/verify-return',
          method: 'POST',
          body: {
            order_number: '{{order_number}}',
          },
          responseMapping: {
            'data.eligible': 'return_eligible',
            'data.order_date': 'order_date',
            'data.refund_amount': 'refund_amount',
          },
        },
        next: 'check_eligibility',
      },
      check_eligibility: {
        id: 'check_eligibility',
        type: 'condition',
        position: { x: 100, y: 500 },
        data: {
          condition: {
            variable: 'return_eligible',
            operator: 'equals',
            value: 'true',
            trueNode: 'eligible_message',
            falseNode: 'not_eligible',
          },
        },
      },
      eligible_message: {
        id: 'eligible_message',
        type: 'message',
        position: { x: 100, y: 600 },
        data: {
          text: '✅ Your order is eligible for return!\n\n💰 Refund Amount: ${{refund_amount}}\n📅 Order Date: {{order_date}}\n\nWould you like to proceed with the return?',
        },
        next: 'confirm_return',
      },
      not_eligible: {
        id: 'not_eligible',
        type: 'message',
        position: { x: 300, y: 600 },
        data: {
          text: '❌ Sorry, this order is not eligible for return.\n\nPossible reasons:\n• Return window expired (30 days)\n• Item already returned\n• Non-returnable item\n\nWould you like to speak with our support team?',
        },
        next: 'ask_agent',
      },
      confirm_return: {
        id: 'confirm_return',
        type: 'buttons',
        position: { x: 100, y: 700 },
        data: {
          text: 'Proceed with return?',
          options: [
            { id: 'yes', label: 'Yes, Return', next: 'process_return' },
            { id: 'no', label: 'Cancel', next: 'end' },
          ],
        },
      },
      process_return: {
        id: 'process_return',
        type: 'webhook',
        position: { x: 100, y: 800 },
        data: {
          url: 'https://your-api.com/returns/create',
          method: 'POST',
          body: {
            order_number: '{{order_number}}',
            reason: '{{selected_option}}',
          },
          responseMapping: {
            'data.return_id': 'return_id',
            'data.label_url': 'shipping_label',
          },
        },
        next: 'return_confirmation',
      },
      return_confirmation: {
        id: 'return_confirmation',
        type: 'message',
        position: { x: 100, y: 900 },
        data: {
          text: '✅ Return request created!\n\n🆔 Return ID: {{return_id}}\n📦 Shipping Label: {{shipping_label}}\n\nInstructions:\n1. Print the shipping label\n2. Pack the item securely\n3. Drop off at any courier location\n4. Refund will be processed within 5-7 business days\n\nThank you!',
        },
        next: 'end',
      },
      ask_agent: {
        id: 'ask_agent',
        type: 'buttons',
        position: { x: 300, y: 700 },
        data: {
          text: 'Need more help?',
          options: [
            { id: 'yes', label: 'Talk to Agent', next: 'assign_agent' },
            { id: 'no', label: 'No Thanks', next: 'end' },
          ],
        },
      },
      assign_agent: {
        id: 'assign_agent',
        type: 'assign_agent',
        position: { x: 300, y: 800 },
        data: {
          message: '👤 Connecting you to our support team...',
        },
        next: 'end',
      },
      end: {
        id: 'end',
        type: 'end',
        position: { x: 100, y: 1000 },
        data: {},
      },
    },
    edges: [],
  },
  settings: {
    isActive: false,
    priority: 9,
    sessionTimeout: 30,
    allowRestart: true,
  },
};

// 4. Customer Support Flow
export const customerSupportFlow = {
  name: 'Customer Support',
  description: 'General customer support and FAQ',
  category: 'customer_support',
  trigger: {
    type: 'keyword',
    keywords: ['help', 'support', 'question', 'problem', 'issue'],
  },
  flowData: {
    startNode: 'welcome',
    nodes: {
      welcome: {
        id: 'welcome',
        type: 'message',
        position: { x: 100, y: 100 },
        data: {
          text: '👋 Hi! I\'m here to help you.\n\nHow can I assist you today?',
        },
        next: 'support_menu',
      },
      support_menu: {
        id: 'support_menu',
        type: 'list',
        position: { x: 100, y: 200 },
        data: {
          text: 'Choose a topic:',
          buttonText: 'Support Topics',
          listTitle: 'How can we help?',
          options: [
            { id: 'shipping', label: 'Shipping Info', description: 'Delivery times and costs', next: 'shipping_info' },
            { id: 'payment', label: 'Payment Methods', description: 'Accepted payment options', next: 'payment_info' },
            { id: 'account', label: 'Account Issues', description: 'Login, password, profile', next: 'account_info' },
            { id: 'product', label: 'Product Questions', description: 'Product details and availability', next: 'product_info' },
            { id: 'other', label: 'Other', description: 'Talk to an agent', next: 'assign_agent' },
          ],
        },
      },
      shipping_info: {
        id: 'shipping_info',
        type: 'message',
        position: { x: 100, y: 300 },
        data: {
          text: '📦 Shipping Information\n\n🚚 Standard Shipping: 5-7 business days - FREE\n⚡ Express Shipping: 2-3 business days - $9.99\n🌟 Next Day: 1 business day - $19.99\n\n🌍 We ship worldwide!\n📍 Track your order anytime with your order number.',
        },
        next: 'ask_more',
      },
      payment_info: {
        id: 'payment_info',
        type: 'message',
        position: { x: 250, y: 300 },
        data: {
          text: '💳 Payment Methods\n\nWe accept:\n✅ Credit/Debit Cards (Visa, Mastercard, Amex)\n✅ PayPal\n✅ Apple Pay\n✅ Google Pay\n✅ Bank Transfer\n\n🔒 All payments are secure and encrypted.',
        },
        next: 'ask_more',
      },
      account_info: {
        id: 'account_info',
        type: 'message',
        position: { x: 400, y: 300 },
        data: {
          text: '👤 Account Help\n\nCommon solutions:\n• Forgot password? Use "Reset Password" on login page\n• Can\'t login? Check your email for verification link\n• Update profile? Go to Account Settings\n\nStill having issues?',
        },
        next: 'ask_more',
      },
      product_info: {
        id: 'product_info',
        type: 'message',
        position: { x: 550, y: 300 },
        data: {
          text: '🛍️ Product Information\n\n• All products come with detailed descriptions\n• Check "Specifications" tab for details\n• Read customer reviews for insights\n• Contact us for specific questions\n\nNeed help finding a product?',
        },
        next: 'ask_more',
      },
      ask_more: {
        id: 'ask_more',
        type: 'buttons',
        position: { x: 100, y: 400 },
        data: {
          text: 'Did this answer your question?',
          options: [
            { id: 'yes', label: 'Yes, Thanks!', next: 'end' },
            { id: 'no', label: 'Need More Help', next: 'assign_agent' },
            { id: 'menu', label: 'Back to Menu', next: 'support_menu' },
          ],
        },
      },
      assign_agent: {
        id: 'assign_agent',
        type: 'assign_agent',
        position: { x: 100, y: 500 },
        data: {
          message: '👤 Connecting you to our support team. Please hold...',
        },
        next: 'end',
      },
      end: {
        id: 'end',
        type: 'end',
        position: { x: 100, y: 600 },
        data: {},
      },
    },
    edges: [],
  },
  settings: {
    isActive: false,
    priority: 5,
    sessionTimeout: 30,
    allowRestart: true,
  },
};

// 5. Abandoned Cart Recovery Flow
export const abandonedCartFlow = {
  name: 'Abandoned Cart Recovery',
  description: 'Re-engage customers who abandoned their cart',
  category: 'sales',
  trigger: {
    type: 'webhook',
  },
  flowData: {
    startNode: 'cart_reminder',
    nodes: {
      cart_reminder: {
        id: 'cart_reminder',
        type: 'message',
        position: { x: 100, y: 100 },
        data: {
          text: '🛒 Hi {{customer_name}}!\n\nWe noticed you left some items in your cart:\n\n{{cart_items}}\n\n💰 Total: ${{cart_total}}\n\nWould you like to complete your purchase?',
        },
        next: 'offer_discount',
      },
      offer_discount: {
        id: 'offer_discount',
        type: 'buttons',
        position: { x: 100, y: 200 },
        data: {
          text: '🎁 Special offer: Get 10% OFF if you complete your order now!\n\nUse code: CART10',
          options: [
            { id: 'complete', label: 'Complete Order', next: 'send_checkout_link' },
            { id: 'browse', label: 'Browse More', next: 'product_suggestions' },
            { id: 'later', label: 'Maybe Later', next: 'save_cart' },
          ],
        },
      },
      send_checkout_link: {
        id: 'send_checkout_link',
        type: 'message',
        position: { x: 100, y: 300 },
        data: {
          text: '✅ Great! Here\'s your checkout link:\n\n{{checkout_url}}\n\n🎁 Your 10% discount (CART10) is already applied!\n\n⏰ Offer expires in 24 hours.',
        },
        next: 'end',
      },
      product_suggestions: {
        id: 'product_suggestions',
        type: 'message',
        position: { x: 250, y: 300 },
        data: {
          text: '🌟 You might also like:\n\n1. {{suggestion_1}} - ${{price_1}}\n2. {{suggestion_2}} - ${{price_2}}\n3. {{suggestion_3}} - ${{price_3}}\n\nWould you like to add any of these to your cart?',
        },
        next: 'assign_agent',
      },
      save_cart: {
        id: 'save_cart',
        type: 'message',
        position: { x: 400, y: 300 },
        data: {
          text: '💾 No problem! Your cart has been saved.\n\n📧 We\'ll send you a reminder email with your 10% discount code.\n\nCome back anytime to complete your purchase!',
        },
        next: 'end',
      },
      assign_agent: {
        id: 'assign_agent',
        type: 'assign_agent',
        position: { x: 250, y: 400 },
        data: {
          message: '👤 Let me connect you with our sales team for personalized assistance...',
        },
        next: 'end',
      },
      end: {
        id: 'end',
        type: 'end',
        position: { x: 100, y: 500 },
        data: {},
      },
    },
    edges: [],
  },
  settings: {
    isActive: false,
    priority: 7,
    sessionTimeout: 30,
    allowRestart: false,
  },
};

/**
 * Seed e-commerce flows for a client
 */
export async function seedEcommerceFlows(clientId, userId) {
  try {
    const flows = [
      orderTrackingFlow,
      productInquiryFlow,
      returnRefundFlow,
      customerSupportFlow,
      abandonedCartFlow,
    ];

    const createdFlows = [];

    for (const flowTemplate of flows) {
      const flow = await VisualBotFlow.create({
        ...flowTemplate,
        clientId,
        metadata: {
          createdBy: userId,
          tags: ['ecommerce', 'template', 'predefined'],
        },
      });

      createdFlows.push(flow);
      logger.info(`Created flow: ${flow.name}`);
    }

    return {
      success: true,
      flows: createdFlows,
      count: createdFlows.length,
    };
  } catch (error) {
    logger.error(`Error seeding e-commerce flows: ${error.message}`);
    throw error;
  }
}

export default {
  orderTrackingFlow,
  productInquiryFlow,
  returnRefundFlow,
  customerSupportFlow,
  abandonedCartFlow,
  seedEcommerceFlows,
};
