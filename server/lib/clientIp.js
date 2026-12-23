// The real address of the visitor, for rate limits.
// Behind Cloudflare (Worker -> Container) every request arrives from the same internal address,
// so req.ip is useless there. Cloudflare's edge sets CF-Connecting-IP and a visitor cannot overwrite it.
// Set CLIENT_IP_HEADER only on a host where that header is always set by the platform.
import { ipKeyGenerator } from 'express-rate-limit';

export function clientIp(req, cfg) {
  const fromHeader = cfg.clientIpHeader ? req.get(cfg.clientIpHeader) : '';
  return (fromHeader && fromHeader.split(',')[0].trim()) || req.ip || 'unknown';
}

/** keyGenerator for express-rate-limit (IPv6 addresses are grouped by /56, as the library advises). */
export const rateLimitKey = (cfg) => (req) => ipKeyGenerator(clientIp(req, cfg));
