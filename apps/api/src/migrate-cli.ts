import { migrate } from "@app/db/src/migrate";
import { OWNER_URL } from "./db.js";
await migrate(OWNER_URL);
console.log("Migrations are up to date.");
