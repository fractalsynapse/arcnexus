/** Identify responses that may succeed again for the same authorized resource. */
export function retryableGatewayStatus(status: number) {
  return status >= 500 || status === 408 || status === 409 || status === 429;
}

export const gatewayConnected = 'gateway-connected';
export const gatewayUnavailable = 'gateway-unavailable';
