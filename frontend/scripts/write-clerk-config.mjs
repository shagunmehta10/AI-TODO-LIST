import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const publishableKey = process.env.CLERK_PUBLISHABLE_KEY || "";
const apiBaseUrl = (process.env.TASKMIND_API_URL || "").replace(/\\/$/, "");
const outputPath = resolve("src/app/clerk-config.ts");

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(
  outputPath,
  `// Generated at build time. The publishable key is safe to expose in the browser.\nexport const CLERK_PUBLISHABLE_KEY: string = ${JSON.stringify(publishableKey)};\n`,
  "utf8"
);

if (!publishableKey) {
  console.warn("CLERK_PUBLISHABLE_KEY is not set; Clerk sign-in will show a configuration error.");
}
