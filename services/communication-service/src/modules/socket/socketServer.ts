import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { config } from '../../config';
import { prisma } from '../../services/db';

let io: SocketIOServer | null = null;

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'PUT'],
    },
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (typeof token !== 'string' || !token) {
      return next(new Error('Authentication required'));
    }
    try {
      const decoded = jwt.verify(token, config.jwtSecret) as { id?: string | number; sub?: string | number };
      const userId = decoded.id || decoded.sub;
      if (!userId) return next(new Error('Invalid authentication token'));
      socket.data.userId = String(userId);
      next();
    } catch {
      next(new Error('Invalid or expired authentication token'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const userId = socket.data.userId as string;
    console.log(`[Socket.IO] Client connected: ${socket.id} (UserId: ${userId})`);

    // Automatically join user's private notification channel room
    socket.join(`user:${userId}`);

    // Join conversation rooms
    socket.on('join_conversation', async (conversationId: string) => {
      if (typeof conversationId !== 'string' || conversationId.length > 128) return;
      try {
        const membership = await prisma.conversationMember.findFirst({
          where: { conversationId, userId },
        });
        if (!membership) {
          socket.emit('room_access_denied', { conversationId });
          return;
        }
        await socket.join(`conversation:${conversationId}`);
        console.log(`[Socket.IO] User ${userId} joined room: conversation:${conversationId}`);
      } catch (error) {
        console.error('[Socket.IO] Could not verify conversation membership:', error);
        socket.emit('room_access_denied', { conversationId });
      }
    });

    socket.on('leave_conversation', (conversationId: string) => {
      if (typeof conversationId !== 'string' || conversationId.length > 128) return;
      socket.leave(`conversation:${conversationId}`);
      console.log(`[Socket.IO] User ${userId} left room: conversation:${conversationId}`);
    });

    // Handle typing status updates
    socket.on('typing_start', (data: { conversationId: string }) => {
      if (typeof data?.conversationId !== 'string' || !socket.rooms.has(`conversation:${data.conversationId}`)) return;
      socket.to(`conversation:${data.conversationId}`).emit('user_typing', {
        conversationId: data.conversationId,
        userId,
      });
    });

    socket.on('typing_stop', (data: { conversationId: string }) => {
      if (typeof data?.conversationId !== 'string' || !socket.rooms.has(`conversation:${data.conversationId}`)) return;
      socket.to(`conversation:${data.conversationId}`).emit('user_stopped_typing', {
        conversationId: data.conversationId,
        userId,
      });
    });

    socket.on('disconnect', () => {
      console.log(`[Socket.IO] Client disconnected: ${socket.id}`);
    });
  });

  return io;
}

export function getIO(): SocketIOServer {
  if (!io) {
    throw new Error('Socket.IO is not initialized!');
  }
  return io;
}

export function emitNotificationToUser(userId: string, notification: any) {
  if (io) {
    io.to(`user:${userId}`).emit('notification_received', notification);
    console.log(`[Socket.IO] Emitted notification to room user:${userId}`);
  }
}

export function emitMessageToConversation(conversationId: string, message: any) {
  if (io) {
    io.to(`conversation:${conversationId}`).emit('message_received', message);
    console.log(`[Socket.IO] Emitted message to room conversation:${conversationId}`);
  }
}
