import { startNotificationWorker } from "./services/notification-service.js";
import { app } from "./app.js";
import { env } from "./config/env.js";
import { createServer } from 'node:http';
import { attachChat } from './chat-socket.js';

const server = createServer(app);
attachChat(server);
server.listen(env.port, () => {
  console.log(`Backend running at http://localhost:${env.port}`);
});

startNotificationWorker();
