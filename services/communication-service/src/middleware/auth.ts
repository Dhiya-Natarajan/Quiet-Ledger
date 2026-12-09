import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    role?: string;
    email?: string;
    org_id?: string | number;
    station_id?: string | number;
  };
}

export function authenticate(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const suppliedServiceToken = req.get('x-service-token') || '';
  if (config.serviceToken && suppliedServiceToken) {
    const expected = Buffer.from(config.serviceToken);
    const supplied = Buffer.from(suppliedServiceToken);
    if (expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied)) {
      req.user = { id: 'internal-service', role: 'INTERNAL_SERVICE' };
      return next();
    }
  }

  if (req.get('x-user-id')) {
    return res.status(401).json({ error: 'Untrusted user identity headers are not accepted' });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authorization is required' });
  }

  const token = authHeader.slice('Bearer '.length);
  if (!token) return res.status(401).json({ error: 'Authorization token is required' });

  try {
    const decoded = jwt.verify(token, config.jwtSecret) as {
      id?: string | number;
      sub?: string | number;
      userId?: string | number;
      role?: string;
      email?: string;
      org_id?: string | number;
      station_id?: string | number;
    };
    const id = decoded.id || decoded.sub || decoded.userId;
    if (!id || !decoded.role) return res.status(401).json({ error: 'Invalid authorization token' });
    req.user = {
      id: String(id),
      role: decoded.role,
      email: decoded.email,
      org_id: decoded.org_id,
      station_id: decoded.station_id,
    };
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired authorization token' });
  }
}
