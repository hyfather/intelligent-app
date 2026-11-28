import { config } from "./config.ts";
import { openDb } from "./db.ts";
import { createGateway } from "./gateway.ts";
import { log } from "./log.ts";
import { makeEngine, Worker } from "./worker.ts";

// Local development: gateway + worker in one process, static files served by
// the gateway (no nginx). `IA_ENGINE=mock npm run dev` needs no API key.
const db = openDb(config.dataDir);
const worker = new Worker(db, config, makeEngine(config));
worker.start();
const gw = createGateway({ db, cfg: config, serveStatic: true });
gw.server.listen(config.port, config.host, () =>
  log.info("dev.ready", { url: `http://${config.host}:${config.port}/`, engine: config.engine }),
);
process.on("SIGINT", async () => {
  await gw.close();
  await worker.stop(5_000);
  process.exit(0);
});
