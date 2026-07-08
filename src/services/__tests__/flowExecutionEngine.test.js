import { isFlowAllowedForNumber } from '../flowExecutionEngine.js';

describe('isFlowAllowedForNumber', () => {
  it('allows the flow when no number scope is configured', () => {
    expect(isFlowAllowedForNumber({ trigger: {} }, '123')).toBe(true);
  });

  it('allows the flow when the incoming number matches the configured scope', () => {
    expect(isFlowAllowedForNumber({ trigger: { phoneNumberIds: ['123', '456'] } }, '456')).toBe(true);
  });

  it('blocks the flow when the incoming number is outside the configured scope', () => {
    expect(isFlowAllowedForNumber({ trigger: { phoneNumberIds: ['123', '456'] } }, '789')).toBe(false);
  });
});
