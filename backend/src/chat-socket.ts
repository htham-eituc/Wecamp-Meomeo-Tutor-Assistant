import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { supabase } from './config/supabase.js';
import { env } from './config/env.js';
import { createSocketIdentity } from './services/socket-identity.js';
import { createChatService } from './services/chat-service.js';
import { chatEvents } from './services/chat-events.js';
import { verifySessionUser } from './config/auth.js';

const verifySocket = createSocketIdentity(async token => {
  const session = await verifySessionUser(token);
  if (session.error || !session.data.user) throw new Error('Authentication required.');
  return supabase.auth.getClaims(token);
}, `${env.supabaseUrl.replace(/\/$/, '')}/auth/v1`);

export function attachChat(server: HttpServer, service = createChatService(), verify = verifySocket) {
  const io = new Server(server, { cors: { origin: env.clientOrigin }, maxHttpBufferSize: 40000 });
  const onMembership = (id: string, userId: string | null) => {
    if (userId) {
      io.in(`user:${userId}`).socketsLeave(`chat:${id}`);
      io.to(`user:${userId}`).emit('chat:revoked', id);
    }
    io.emit('chat:refresh');
  };
  const onMessage = async (message: { conversationId: string }) => {
    const sockets = await io.in(`chat:${message.conversationId}`).fetchSockets();
    await Promise.all(sockets.map(async socket => {
      try { await verify(socket.handshake.auth.token); await service.member(socket.data.identity.userId, message.conversationId); socket.emit('chat:message', message); }
      catch { socket.leave(`chat:${message.conversationId}`); socket.emit('chat:revoked', message.conversationId); }
    }));
    io.emit('chat:refresh');
  };
  chatEvents.on('membership', onMembership);
  chatEvents.on('message', onMessage);
  const onRead = (read: {userId:string}) => { io.to(`user:${read.userId}`).emit('chat:refresh'); };
  chatEvents.on('read', onRead);
  server.once('close', () => { chatEvents.off('membership', onMembership); chatEvents.off('message', onMessage); chatEvents.off('read', onRead); });
  io.use(async (socket, next) => {
    try { socket.data.identity = await verify(socket.handshake.auth.token); next(); }
    catch { next(new Error('Authentication required.')); }
  });
  io.on('connection', socket => {
    const { userId, expiresAt } = socket.data.identity;
    socket.join(`user:${userId}`);
    const timer = setTimeout(() => socket.disconnect(true), Math.min(expiresAt - Date.now(), 2147483647));
    socket.on('disconnect', () => clearTimeout(timer));
    let count = 0, windowStart = Date.now();
    function handler<T>(name: string, operation: (input: T) => Promise<unknown>) {
      socket.on(name, async (input, ack) => {
        if (typeof ack !== 'function') return;
        if (Date.now() >= expiresAt) { ack({ error: 'Session expired.' }); socket.disconnect(true); return; }
        if (Date.now() - windowStart > 10000) { count = 0; windowStart = Date.now(); }
        if (++count > 60) { ack({ error: 'Please slow down.' }); return; }
        try { await verify(socket.handshake.auth.token); ack({ data: await operation(input) }); }
        catch { ack({ error: 'Unable to complete chat request.' }); }
      });
    }
    handler('chat:join', async (id: string) => { await service.member(userId, id); await socket.join(`chat:${id}`); return true; });
    handler('chat:leave', async (id: string) => { await socket.leave(`chat:${id}`); return true; });
    handler('chat:send', async (input: Parameters<typeof service.send>[1]) => {
      const message = await service.send(userId, input);
      return message;
    });
    handler('chat:read', async (id: string) => { const read = await service.read(userId, id); io.to(`chat:${id}`).emit('chat:read', read); return read; });
  });
  return io;
}
