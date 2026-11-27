import Ajv, { type ValidateFunction } from "ajv";
import inboxSchema from "./schemas/inbox.schema.json";
import decisionsSchema from "./schemas/decisions.schema.json";
import viewSchema from "./schemas/view.schema.json";

const ajv = new Ajv({ allErrors: false, strict: false });

const compiled = {
  inbox: ajv.compile(inboxSchema),
  decisions: ajv.compile(decisionsSchema),
  view: ajv.compile(viewSchema),
};

export type SchemaName = keyof typeof compiled;

export function validate(name: SchemaName, value: unknown): { ok: true } | { ok: false; error: string } {
  const fn: ValidateFunction = compiled[name];
  if (fn(value)) return { ok: true };
  const e = fn.errors?.[0];
  return { ok: false, error: e ? `${e.instancePath || "/"} ${e.message ?? "invalid"}`.slice(0, 200) : "invalid" };
}
