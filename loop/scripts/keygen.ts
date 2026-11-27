// Generates the Ed25519 view-signing key pair.
// VIEWS_SIGNING_KEY (private) goes ONLY into the loop's environment.
// VIEWS_PUBLIC_KEY goes into Vercel.
import { generateKeyPairSync } from "node:crypto";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const priv = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const pub = publicKey.export({ format: "der", type: "spki" }).toString("base64");
process.stdout.write(`VIEWS_SIGNING_KEY=${priv}\nVIEWS_PUBLIC_KEY=${pub}\n`);
