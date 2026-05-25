#!/usr/bin/env node

const LOCAL_CORE_IMPORT_URL = new URL("../../adpages-audit-core/dist/index.js", import.meta.url);

const HELP_TEXT = `Usage:
  adpages utm --url <url> --source <source> --medium <medium> --campaign <campaign> [--term <term>] [--content <content>]
  adpages ads-check --headline <text> [--headline <text>] --description <text> [--description <text>]
  adpages schema --name <business name> [--url <url>] [--phone <phone>] [--area <area>]
  adpages help

Commands:
  utm        Build a normalized UTM URL and print it to stdout.
  ads-check  Validate Google Ads headlines and descriptions.
  schema     Generate LocalBusiness JSON-LD.
  help       Show this help message.

Notes:
  This CLI runs locally and uses @a1local/adpages-audit-core for deterministic UTM, schema, and copy checks.`;

class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}

async function main(argv) {
  const [command = "help", ...args] = argv;

  if (command === "help" || command === "--help" || command === "-h") {
    console.log(HELP_TEXT);
    return;
  }

  if (hasHelpFlag(args)) {
    console.log(HELP_TEXT);
    return;
  }

  if (command === "utm") {
    await runUtm(args);
    return;
  }

  if (command === "ads-check") {
    await runAdsCheck(args);
    return;
  }

  if (command === "schema") {
    await runSchema(args);
    return;
  }

  throw new UsageError(`Unknown command "${command}". Run "adpages help" for usage.`);
}

async function runUtm(args) {
  const parsed = parseFlags(args);
  assertAllowedFlags("utm", parsed, ["url", "source", "medium", "campaign", "term", "content"]);
  assertNoPositionals("utm", parsed);

  const parameters = {
    source: getOne(parsed, "source", true),
    medium: getOne(parsed, "medium", true),
    campaign: getOne(parsed, "campaign", true),
    term: getOne(parsed, "term", false),
    content: getOne(parsed, "content", false)
  };
  const url = getOne(parsed, "url", true);
  const core = await loadCore();

  try {
    const outputUrl = core.buildUtmUrl(url, parameters);
    console.log(outputUrl);
  } catch (error) {
    throw new UsageError(`Invalid --url value: ${error.message}`);
  }

  const validation = core.validateUtmParameters(parameters);
  if (!validation.ok) {
    console.error("Warnings:");
    for (const warning of validation.warnings) console.error(`- ${warning}`);
  }
}

async function runAdsCheck(args) {
  const parsed = parseFlags(args);
  assertAllowedFlags("ads-check", parsed, ["headline", "description"]);
  assertNoPositionals("ads-check", parsed);

  const headlines = getMany(parsed, "headline");
  const descriptions = getMany(parsed, "description");
  if (headlines.length === 0 && descriptions.length === 0) {
    throw new UsageError("ads-check requires at least one --headline or --description value.");
  }

  const core = await loadCore();
  const validation = core.validateGoogleAdsCopy({ headlines, descriptions });

  console.log(
    `Headlines: ${validation.summary.headlines} (limit ${validation.summary.headlineLimit}), descriptions: ${validation.summary.descriptions} (limit ${validation.summary.descriptionLimit})`
  );
  console.log(validation.ok ? "Status: OK" : "Status: FAIL");

  if (validation.issues.length > 0) {
    console.log("Issues:");
    for (const issue of validation.issues) {
      const index = issue.index + 1;
      console.log(
        `- ${issue.status.toUpperCase()} ${issue.field} ${index}: ${issue.message} (${issue.length}/${issue.limit})`
      );
    }
  }

  if (!validation.ok) process.exitCode = 1;
}

async function runSchema(args) {
  const parsed = parseFlags(args);
  assertAllowedFlags("schema", parsed, ["name", "url", "phone", "area"]);
  assertNoPositionals("schema", parsed);

  const input = {
    name: getOne(parsed, "name", true),
    url: getOne(parsed, "url", false),
    phone: getOne(parsed, "phone", false),
    areaServed: getMany(parsed, "area")
  };
  const core = await loadCore();
  const schema = core.generateLocalBusinessSchema(input);
  console.log(core.toJsonLdScript(schema));
}

async function loadCore() {
  try {
    return await import("@a1local/adpages-audit-core");
  } catch (error) {
    try {
      return await import(LOCAL_CORE_IMPORT_URL.href);
    } catch (fallbackError) {
      throw new UsageError(
        `Could not load @a1local/adpages-audit-core or the local sibling build at ${LOCAL_CORE_IMPORT_URL.pathname}. Reinstall @a1local/adpages-cli or run npm run build:adpages-core from the repository root. Original errors: ${error.message}; ${fallbackError.message}`
      );
    }
  }
}

function parseFlags(args) {
  const flags = new Map();
  const positionals = [];

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }

    const equalsIndex = token.indexOf("=");
    const name = equalsIndex === -1 ? token.slice(2) : token.slice(2, equalsIndex);
    if (!name) throw new UsageError("Empty option names are not supported.");

    const value = equalsIndex === -1 ? args[index + 1] : token.slice(equalsIndex + 1);
    if (value === undefined || (equalsIndex === -1 && value.startsWith("--"))) {
      throw new UsageError(`Option --${name} requires a value.`);
    }
    if (equalsIndex === -1) index += 1;

    const values = flags.get(name) ?? [];
    values.push(value);
    flags.set(name, values);
  }

  return { flags, positionals };
}

function getOne(parsed, name, required) {
  const values = parsed.flags.get(name) ?? [];
  if (values.length > 1) throw new UsageError(`Option --${name} can only be provided once.`);
  if (required && (values.length === 0 || values[0].trim() === "")) {
    throw new UsageError(`Missing required option --${name}.`);
  }
  return values[0];
}

function getMany(parsed, name) {
  return parsed.flags.get(name) ?? [];
}

function assertAllowedFlags(command, parsed, allowed) {
  const allowedSet = new Set(allowed);
  for (const flag of parsed.flags.keys()) {
    if (!allowedSet.has(flag)) throw new UsageError(`Unknown option --${flag} for ${command}.`);
  }
}

function assertNoPositionals(command, parsed) {
  if (parsed.positionals.length > 0) {
    throw new UsageError(`Unexpected argument for ${command}: ${parsed.positionals.join(" ")}`);
  }
}

function hasHelpFlag(args) {
  return args.includes("--help") || args.includes("-h");
}

main(process.argv.slice(2)).catch((error) => {
  if (error instanceof UsageError) {
    console.error(`Error: ${error.message}`);
    console.error("");
    console.error(HELP_TEXT);
    process.exitCode = 1;
    return;
  }

  console.error(error);
  process.exitCode = 1;
});
