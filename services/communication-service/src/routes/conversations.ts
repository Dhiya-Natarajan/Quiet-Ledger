import { Router, Response } from 'express';
import { prisma } from '../services/db';
import { authenticate, AuthenticatedRequest } from '../middleware/auth';
import { emitMessageToConversation } from '../modules/socket/socketServer';

const router = Router();

// POST /conversations - Create a conversation
router.post('/', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { title, isGroup, memberIds } = req.body;
    const currentUserId = req.user?.id;
    if (!currentUserId) return res.status(401).json({ error: 'Authentication required' });
    if (req.user?.role !== 'platform_admin' && Array.isArray(memberIds) &&
        memberIds.some((memberId) => String(memberId) !== currentUserId)) {
      return res.status(403).json({ error: 'Only platform admins can create conversations for other users' });
    }

    const allMemberIds = Array.from(new Set([currentUserId, ...(memberIds || [])]));

    const conversation = await prisma.conversation.create({
      data: {
        title: title || (isGroup ? 'Group Conversation' : 'Direct Message'),
        isGroup: Boolean(isGroup),
        members: {
          create: allMemberIds.map((userId) => ({
            userId,
            role: userId === currentUserId ? 'ADMIN' : 'MEMBER',
          })),
        },
      },
      include: {
        members: true,
      },
    });

    return res.status(201).json(conversation);
  } catch (error: any) {
    console.error('Error creating conversation:', error);
    return res.status(500).json({ error: error.message || 'Internal server error' });
  }
});

// GET /conversations - List user's conversations
router.get('/', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const requestedUserId = req.query.userId as string;
    if (requestedUserId && requestedUserId !== req.user?.id && req.user?.role !== 'platform_admin') {
      return res.status(403).json({ error: 'You can only view your own conversations' });
    }
    const userId = requestedUserId || req.user?.id;
    if (!userId) {
      return res.status(400).json({ error: 'User ID is required' });
    }

    const conversations = await prisma.conversation.findMany({
      where: {
        members: {
          some: { userId },
        },
      },
      include: {
        members: true,
        messages: {
          take: 1,
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return res.json({ conversations });
  } catch (error: any) {
    console.error('Error fetching conversations:', error);
    return res.status(500).json({ error: error.message || 'Internal server error' });
  }
});

// GET /conversations/:id/messages - Get chat history
router.get('/:id/messages', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const membership = await prisma.conversationMember.findFirst({
      where: { conversationId: id, userId: req.user?.id },
    });
    if (!membership && req.user?.role !== 'platform_admin') {
      return res.status(403).json({ error: 'You are not a member of this conversation' });
    }
    const limit = parseInt(req.query.limit as string || '100', 10);

    const messages = await prisma.message.findMany({
      where: { conversationId: id },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });

    return res.json({ conversationId: id, messages });
  } catch (error: any) {
    console.error('Error fetching messages:', error);
    return res.status(500).json({ error: error.message || 'Internal server error' });
  }
});

// POST /conversations/:id/messages - Send a chat message
router.post('/:id/messages', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { content, mediaUrl } = req.body;
    const actualSenderId = req.user?.id;
    if (!actualSenderId) return res.status(401).json({ error: 'Authentication required' });

    if (!content) {
      return res.status(400).json({ error: 'Message content is required' });
    }

    // Verify conversation exists
    const conversation = await prisma.conversation.findUnique({
      where: { id },
    });

    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found' });
    }
    const membership = await prisma.conversationMember.findFirst({
      where: { conversationId: id, userId: actualSenderId },
    });
    if (!membership && req.user?.role !== 'platform_admin') {
      return res.status(403).json({ error: 'You are not a member of this conversation' });
    }

    // Create message record
    const message = await prisma.message.create({
      data: {
        conversationId: id,
        senderId: actualSenderId,
        content,
        mediaUrl,
      },
    });

    // Touch conversation updatedAt timestamp
    await prisma.conversation.update({
      where: { id },
      data: { updatedAt: new Date() },
    });

    // Broadcast live over Socket.IO room conversation:<id>
    emitMessageToConversation(id, message);

    return res.status(201).json(message);
  } catch (error: any) {
    console.error('Error sending conversation message:', error);
    return res.status(500).json({ error: error.message || 'Internal server error' });
  }
});

export default router;
