import { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { SocketEvents } from '@smartprint/shared';
import { logger } from '../../config/logger.js';

export interface RealtimeNotifier {
  emitOrderUpdated(shopId: string, orderId: string, payload: unknown): void;
  emitAgentJobAvailable(shopId: string, payload: unknown): void;
  emitAgentJobCancelled(shopId: string, payload: unknown): void;
  emitDashboardRefresh(shopId: string): void;
  close(): Promise<void>;
}

export class NoopRealtimeNotifier implements RealtimeNotifier {
  emitOrderUpdated(): void {}
  emitAgentJobAvailable(): void {}
  emitAgentJobCancelled(): void {}
  emitDashboardRefresh(): void {}
  async close(): Promise<void> {}
}

export class SocketService implements RealtimeNotifier {
  private readonly io: SocketIOServer;

  constructor(httpServer: HttpServer, corsOrigin: string) {
    this.io = new SocketIOServer(httpServer, {
      cors: {
        origin: corsOrigin.split(',').map((s) => s.trim()),
        methods: ['GET', 'POST'],
      },
    });

    this.io.on('connection', (socket) => {
      socket.on('subscribe:order', (orderId: string) => {
        if (typeof orderId === 'string' && orderId.length > 0) {
          socket.join(`order:${orderId}`);
        }
      });

      socket.on('subscribe:shop', (shopId: string) => {
        if (typeof shopId === 'string' && shopId.length > 0) {
          socket.join(`shop:${shopId}`);
        }
      });

      socket.on('subscribe:agent', (shopId: string) => {
        if (typeof shopId === 'string' && shopId.length > 0) {
          socket.join(`agent:${shopId}`);
        }
      });

      socket.on('disconnect', () => {
        logger.debug({ socketId: socket.id }, 'Socket disconnected');
      });
    });
  }

  emitOrderUpdated(shopId: string, orderId: string, payload: unknown): void {
    this.io.to(`order:${orderId}`).to(`shop:${shopId}`).emit(SocketEvents.ORDER_STATUS_UPDATED, payload);
  }

  emitAgentJobAvailable(shopId: string, payload: unknown): void {
    this.io.to(`agent:${shopId}`).to(`shop:${shopId}`).emit(SocketEvents.AGENT_JOB_AVAILABLE, payload);
  }

  emitAgentJobCancelled(shopId: string, payload: unknown): void {
    this.io.to(`agent:${shopId}`).to(`shop:${shopId}`).emit(SocketEvents.AGENT_JOB_CANCELLED, payload);
  }

  emitDashboardRefresh(shopId: string): void {
    this.io.to(`shop:${shopId}`).emit(SocketEvents.DASHBOARD_REFRESH, { shopId });
  }

  async close(): Promise<void> {
    await this.io.close();
  }
}
