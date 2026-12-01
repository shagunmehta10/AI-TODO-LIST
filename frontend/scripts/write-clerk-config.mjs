import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const publishableKey = process.env.CLERK_PUBLISHABLE_KEY || "";
const apiBaseUrl = (process.env.TASKMIND_API_URL || "").replace(/\\/$/, "");
const outputPath = resolve("src/app/clerk-config.ts");

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(
  outputPath,
  `// Generated at build time. These values are public client configuration.\nexport const CLERK_PUBLISHABLE_KEY: string = ${JSON.stringify(publishableKey)};\nexport const TASKMIND_API_URL: string = ${JSON.stringify(apiBaseUrl)};\n`,
  "utf8"
);

if (!publishableKey) {
  console.warn("CLERK_PUBLISHABLE_KEY is not set; Clerk sign-in will show a configuration error.");
}
