import { lstat, readFile } from "node:fs/promises";

export const MAX_IMPORT_YAML_BYTES = 128 * 1024;

export async function readSafeTextFile(
  path: string,
  maximumBytes: number,
  kind: string,
): Promise<string> {
  const file = await lstat(path);
  if (file.isSymbolicLink()) {
    throw new Error(`${path} must not be a symbolic link`);
  }
  if (!file.isFile()) {
    throw new Error(`${path} must be a regular ${kind} file`);
  }
  if (file.size > maximumBytes) {
    throw new Error(`${path} exceeds the maximum ${kind} size of ${maximumBytes} bytes`);
  }
  return readFile(path, "utf8");
}
