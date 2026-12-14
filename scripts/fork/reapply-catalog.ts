#!/usr/bin/env bun
/**
 * Re-apply the fork's additions to catalog files upstream regenerates, then
 * recompile rules.json from the KDL sources.
 *
 *   bun scripts/fork/reapply-catalog.ts
 *
 * Upstream rewrites these files in most releases, so every merge conflicts on
 * them. merge-upstream.sh takes upstream's copies and runs this script instead
 * of resolving them by hand; verify.sh runs it to catch a stale catalog.
 * Idempotent. Needs the checkout's dependencies and natives
 * (scripts/fork/install.sh --no-launcher): gen:compat loads the native addon.
 *
 * Upstream ships the Keenable search engine (`web/keenable`); the fork adds
 * only its `/login keenable` entry (rules/auth/keenable.kdl).
 */
import * as path from "node:path";

const root = path.resolve(import.meta.dir, "../..");
const catalog = path.join(root, "packages/catalog");

// `/login` roster: every loginable provider must be listed. Keenable goes after Exa.
const orderPath = path.join(catalog, "src/compat/rules/auth/_order.kdl");
const order = await Bun.file(orderPath).text();
if (!order.includes('"keenable"')) {
	if (!order.includes('"exa" ')) throw new Error(`${orderPath}: "exa" not found; place "keenable" by hand`);
	await Bun.write(orderPath, order.replace('"exa" ', '"exa" "keenable" '));
	console.log('Added "keenable" to login-order');
}

const gen = Bun.spawnSync(["bun", "run", "gen:compat"], { cwd: catalog, stdout: "inherit", stderr: "inherit" });
if (gen.exitCode !== 0) throw new Error(`gen:compat failed with exit code ${gen.exitCode}`);
