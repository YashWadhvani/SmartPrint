import bcrypt from 'bcryptjs';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { AppEnv } from '../config/env.js';
import { AgentRecord, ISmartPrintRepository } from '../repositories/interfaces.js';
import { AppError } from './errorHandler.js';

export interface AdminTokenClaims {
  sub: string;
  email: string;
  role: 'ADMIN' | 'SHOPKEEPER';
  shopId: string;
}

export interface AuthenticatedRequest extends Request {
  admin?: AdminTokenClaims;
  agent?: AgentRecord;
}

export function createAuthMiddleware(repo: ISmartPrintRepository, appEnv: AppEnv) {
  function requireAdminAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      next(new AppError('Missing admin authorization token.', 401, 'UNAUTHORIZED'));
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    try {
      const claims = jwt.verify(token, appEnv.JWT_ADMIN_SECRET) as AdminTokenClaims;
      req.admin = claims;
      next();
    } catch {
      next(new AppError('Invalid or expired admin token.', 401, 'UNAUTHORIZED'));
    }
  }

  async function requireAgentAuth(
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const deviceIdentifier = req.headers['x-agent-device-id'];
      const authHeader = req.headers.authorization;
      const devId = Array.isArray(deviceIdentifier) ? deviceIdentifier[0] : deviceIdentifier;

      if (!devId || !authHeader || !authHeader.startsWith('Bearer ')) {
        throw new AppError('Missing agent device credentials.', 401, 'AGENT_UNAUTHORIZED');
      }

      const apiKey = authHeader.slice('Bearer '.length).trim();
      const agent = await repo.getAgentByDeviceIdentifier(devId);
      if (!agent || !agent.isActive) {
        throw new AppError('Agent device is not registered or is disabled.', 401, 'AGENT_UNAUTHORIZED');
      }

      const ok = await bcrypt.compare(apiKey, agent.apiKeyHash);
      if (!ok) {
        throw new AppError('Invalid agent API key.', 401, 'AGENT_UNAUTHORIZED');
      }

      req.agent = agent;
      next();
    } catch (err) {
      next(err);
    }
  }

  return { requireAdminAuth, requireAgentAuth };
}
