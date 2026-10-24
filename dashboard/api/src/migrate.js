import { loadConfig } from "./config.js";
import { createDb, migrate } from "./db.js";

const db = await createDb(loadConfig());
await migrate(db);
console.log("migrations applied");
await db.close();
