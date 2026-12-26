import { startNotificationWorker } from "./services/notification-service.js";
import { app } from "./app.js";
import { env } from "./config/env.js";

app.listen(env.port, () => {
  console.log(`Backend running at http://localhost:${env.port}`);
});

startNotificationWorker();
