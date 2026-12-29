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
//   4. If a pod has no owner (the data from before accounts existed), print a
//      new one-time claim code for it. This step only warns if it fails.

import { spawnSync } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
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

  // The dev sign-in stand-in must never be switched on in a deployed Worker.
  if (config.vars?.DEV_USER_EMAIL !== undefined) {
    fail(`${targetName} sets DEV_USER_EMAIL. That's for local development only; remove it from wrangler.jsonc.`);
  }

  // Sign-in: without these the Worker refuses every request, so don't ship it.
  const team = config.vars?.ACCESS_TEAM_DOMAIN ?? "";
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(team)) {
    fail(`${targetName} ACCESS_TEAM_DOMAIN "${team}" isn't a Cloudflare Access team domain (like name.cloudflareaccess.com). Set it in wrangler.jsonc.`);
  }
  const auds = String(config.vars?.ACCESS_AUD ?? "").split(",").map((a) => a.trim()).filter(Boolean);
  if (auds.length === 0 || !auds.every((a) => /^[0-9a-f]{64}$/i.test(a))) {
    fail(`${targetName} ACCESS_AUD must be one or more 64-character Access audience tags. Set it in wrangler.jsonc.`);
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

// No 0/O, 1/I/L or U: easy to read out of a build log and type on a phone.
const CLAIM_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
const CLAIM_DAYS = 7;

/** Runs wrangler without stopping the deploy on failure. Returns stdout, or null. */
function tryWrangler(args) {
  const result = spawnSync("npx", ["--no-install", "wrangler", ...args], {
    stdio: ["ignore", "pipe", "inherit"],
    encoding: "utf8",
    env: { ...process.env, CI: "true", WRANGLER_HIDE_BANNER: "true" },
  });
  return result.status === 0 ? result.stdout : null;
}

function d1Rows(stdout) {
  const start = stdout.indexOf("[");
  const parsed = JSON.parse(stdout.slice(start));
  return parsed[0]?.results ?? [];
}

/**
 * Pods with no owner can be claimed in the app with a one-time code. Only its
 * hash goes in the database; the code itself appears only in this build log,
 * which only people with access to the Cloudflare account can read.
 */
function issueClaimCodes(envFlag, targetName) {
  console.log("\nChecking for pods with no owner...");
  const out = tryWrangler([
    "d1", "execute", "DB", "--remote", envFlag, "--json", "--command",
    "SELECT p.id, p.name FROM pods p WHERE NOT EXISTS (SELECT 1 FROM pod_members m WHERE m.pod_id = p.id AND m.role = 'owner')",
  ]);
  let pods;
  try {
    pods = out === null ? null : d1Rows(out);
  } catch {
    pods = null;
  }
  if (pods === null) {
    console.warn("⚠ Couldn't check for unclaimed pods. The deploy itself is fine; the next deploy will try again.");
    return;
  }
  if (pods.length === 0) {
    console.log("✔ Every pod has an owner.");
    return;
  }
  for (const pod of pods) {
    const id = Number(pod.id);
    if (!Number.isSafeInteger(id)) continue;
    let code = "";
    for (let i = 0; i < 16; i++) code += CLAIM_ALPHABET[randomInt(CLAIM_ALPHABET.length)];
    const hash = createHash("sha256").update(code).digest("hex");
    const expires = new Date(Date.now() + CLAIM_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const saved = tryWrangler([
      "d1", "execute", "DB", "--remote", envFlag, "--json", "--command",
      `INSERT INTO pod_claim_codes (pod_id, code_hash, expires_at) VALUES (${id}, '${hash}', '${expires}') ` +
        "ON CONFLICT (pod_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at",
    ]);
    if (saved === null) {
      console.warn(`⚠ Couldn't save a claim code for pod ${id}. The next deploy will try again.`);
      continue;
    }
    const pretty = code.match(/.{4}/g).join("-");
    const line = "=".repeat(60);
    console.log(`\n${line}\n  Pod "${String(pod.name)}" (${targetName}) has no owner yet.\n` +
      `  To claim it, sign in to podlog, choose "Claim a pod", and enter:\n\n      ${pretty}\n\n` +
      `  Works once, for ${CLAIM_DAYS} days. Each deploy replaces it with a new code.\n${line}`);
  }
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

  issueClaimCodes(envFlag, targetName);
}

main();
