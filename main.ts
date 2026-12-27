import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const source = "/bot/PREDICTED.json";
const destination = "/output/PREDICTED.json";

async function copy(sourcePath: string, destinationPath: string): Promise<void> {
  await mkdir(dirname(destinationPath), { recursive: true });
  await copyFile(sourcePath, destinationPath);
}

try {
  await copy(source, destination);
} catch (error: unknown) {
  // Local development fallback; the hosted runner always uses /bot and /output.
  if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
  await copy(resolve("./PREDICTED.json"), resolve("./output/PREDICTED.json"));
}
