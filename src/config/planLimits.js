export const PLAN_LIMITS = {
  Free: {
    teamMembers: 1,
    messagesPerMonth: 500,
    contacts: 250,
    flows: 2,
    templates: 5,
  },
  Starter: {
    teamMembers: 2,
    messagesPerMonth: 3000,
    contacts: 1500,
    flows: 5,
    templates: 20,
  },
  Growth: {
    teamMembers: 5,
    messagesPerMonth: 15000,
    contacts: 10000,
    flows: 20,
    templates: 75,
  },
  Pro: {
    teamMembers: 10,
    messagesPerMonth: 50000,
    contacts: 50000,
    flows: 50,
    templates: 150,
  },
  Business: {
    teamMembers: 25,
    messagesPerMonth: 150000,
    contacts: 150000,
    flows: 100,
    templates: 500,
  },
  Enterprise: {
    teamMembers: -1, // unlimited
    messagesPerMonth: -1, // unlimited
    contacts: -1, // unlimited
    flows: -1, // unlimited
    templates: -1, // unlimited
  },
};

export const getPlanLimit = (plan, feature) => {
  const limits = PLAN_LIMITS[plan] || PLAN_LIMITS.Free;
  return limits[feature] || 0;
};

export const isUnlimited = (limit) => {
  return limit === -1;
};
