#!/usr/bin/env node
// Deploy podlog to production or to a branch preview.
//
//   node scripts/deploy.mjs production   (npm run deploy)
//   node scripts/deploy.mjs preview      (npm run deploy:preview)
//   node scripts/deploy.mjs <target> --check-only
//
// Steps, each of which stops the deploy if it fails:
//   1. Check the resolved Wrangler config for the target: the right Worker name,
//      the right D1 database, a real database ID, and (for previews) no
//      production database anywhere in the bindings.
//   2. Apply pending D1 migrations to that target's remote database, without
//      prompts, then confirm that none are left pending.
//   3. Production: `wrangler deploy`. Preview: `wrangler versions upload`, which
//      creates a preview version (with a preview URL) and does not change what
//      production serves.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { unstable_readConfig } from "wrangler";

const WORKER_NAME = "podlog";
const PRODUCTION_BRANCH = "main";

const TARGETS = {
  production: {
    // An explicit empty --env selects the top-level config and ignores any
    // CLOUDFLARE_ENV value set in the build environment.
    envArg: "",
    databaseName: "podlog-prod",
    environmentVar: "production",
  },
  preview: {
    envArg: "preview",
    databaseName: "podlog-preview",
    environmentVar: "preview",
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(message) {
  console.error(`\n✖ Deploy stopped: ${message}\n`);
  process.exit(1);
}

function readTarget(envArg) {
  return unstable_readConfig(
    { config: "wrangler.jsonc", env: envArg },
    { hideWarnings: true },
  );
}

function dbBindings(config) {
  return config.d1_databases ?? [];
}

/** Throws (via fail) unless the config for `targetName` is safe to deploy. */
function checkTarget(targetName) {
  const target = TARGETS[targetName];
  if (!target) fail(`unknown target "${targetName}". Use "production" or "preview".`);

  // A redirected config (.wrangler/deploy/config.json) would make Wrangler use a
  // different file from the one checked here.
  if (existsSync(".wrangler/deploy/config.json")) {
    fail(".wrangler/deploy/config.json exists, so Wrangler would not read wrangler.jsonc.");
  }

  const branch = process.env.WORKERS_CI_BRANCH;
  if (targetName === "production" && branch && branch !== PRODUCTION_BRANCH) {
    fail(`production deploy requested from branch "${branch}"; only "${PRODUCTION_BRANCH}" may deploy to production.`);
  }

  const prod = readTarget(TARGETS.production.envArg);
  const config = targetName === "production" ? prod : readTarget(target.envArg);

  if (config.name !== WORKER_NAME) {
    fail(`Worker name is "${config.name}", expected "${WORKER_NAME}".`);
  }

  const prodDbs = dbBindings(prod);
  const prodDb = prodDbs.find((d) => d.binding === "DB");
  if (!prodDb || prodDb.database_name !== TARGETS.production.databaseName) {
    fail(`production DB binding must point at ${TARGETS.production.databaseName}.`);
  }

  const dbs = dbBindings(config);
  if (dbs.length !== 1 || dbs[0].binding !== "DB") {
    fail(`${targetName} must have exactly one D1 binding, named DB (found ${dbs.length}).`);
  }
  const db = dbs[0];

  if (db.database_name !== target.databaseName) {
    fail(`${targetName} DB is "${db.database_name}", expected "${target.databaseName}".`);
  }
  if (!UUID.test(db.database_id ?? "")) {
    fail(`${targetName} database_id "${db.database_id}" is not a real D1 database ID. Set it in wrangler.jsonc.`);
  }
  if (db.preview_database_id !== undefined) {
    fail(`${targetName} DB must not set preview_database_id.`);
  }
  if (config.vars?.ENVIRONMENT !== target.environmentVar) {
    fail(`${targetName} ENVIRONMENT var is "${config.vars?.ENVIRONMENT}", expected "${target.environmentVar}".`);
  }

  if (targetName === "preview") {
    if (!UUID.test(prodDb.database_id ?? "")) {
      fail("production database_id is not set, so the preview cannot be proven separate from it.");
    }
    if (db.database_id.toLowerCase() === prodDb.database_id.toLowerCase()) {
      fail("preview DB has the same database_id as production.");
    }
  }

  console.log(`✔ ${targetName}: Worker "${config.name}", DB -> ${db.database_name} (${db.database_id})`);
  return config;
}

function wrangler(args, { capture = false, env = {} } = {}) {
  console.log(`\n$ wrangler ${args.join(" ")}`);
  const result = spawnSync("npx", ["--no-install", "wrangler", ...args], {
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
    env: { ...process.env, CI: "true", WRANGLER_HIDE_BANNER: "true", ...env },
  });
  if (capture && result.stdout) process.stdout.write(result.stdout);
  if (result.error) fail(`could not run wrangler: ${result.error.message}`);
  if (result.status !== 0) fail(`"wrangler ${args.join(" ")}" exited with code ${result.status}.`);
  return result.stdout ?? "";
}

function main() {
  const [targetName, ...flags] = process.argv.slice(2);
  checkTarget(targetName);
  if (flags.includes("--check-only")) return;

  const envFlag = `--env=${TARGETS[targetName].envArg}`;

  wrangler(["d1", "migrations", "apply", "DB", "--remote", "--force", envFlag]);

  // Belt and braces: confirm nothing is still pending before shipping code
  // that may depend on the new schema.
  const pending = wrangler(["d1", "migrations", "list", "DB", "--remote", envFlag], { capture: true });
  if (!pending.includes("No migrations to apply")) {
    fail("migrations are still pending after apply.");
  }

  if (targetName === "production") {
    wrangler(["deploy", envFlag]);
  } else {
    // Ask Wrangler to name the preview after the branch (from WORKERS_CI_BRANCH),
    // so each branch keeps the same preview link across pushes.
    wrangler(["versions", "upload", envFlag], { env: { WRANGLER_CI_GENERATE_PREVIEW_ALIAS: "true" } });
  }
}

main();
