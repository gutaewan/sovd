import { createHash, randomUUID } from "node:crypto";
import { lstat, open, rename, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";
import { BackendError } from "../../core/backend.ts";
import { parseDiagnosticBindings } from "./binding-loader.ts";
import type {
  OdxImportCatalog,
  OtxCatalog,
  OdxOtxProjectInput,
} from "./model.ts";
import { parseOdxMetadata } from "./odx-loader.ts";
import { parseOtxMetadata } from "./otx-loader.ts";
import { buildDiagnosticProject } from "./project-loader.ts";
import { parseRuntimeOverlay } from "./runtime-overlay-loader.ts";
import { MAX_IMPORT_YAML_BYTES, readSafeTextFile } from "./safe-file.ts";
import { MAX_IMPORT_XML_BYTES } from "./safe-xml.ts";

export type DiagnosticDocumentKind = "odx" | "otx";

export interface DiagnosticDocumentPaths {
  odxPath: string;
  otxPath: string;
  bindingsPath: string;
  runtimePath: string;
}

export interface DiagnosticDocumentError {
  scope: "document" | "project";
  message: string;
}

export interface DiagnosticDocumentValidation {
  valid: boolean;
  documentValid: boolean;
  projectValid: boolean;
  validationLevel: "metadata-subset";
  officialXsdValidated: false;
  errors: DiagnosticDocumentError[];
}

export interface OdxOutline {
  kind: "odx";
  variants: Array<{
    id: string;
    name: string;
    dataObjectProperties: Array<{
      id: string;
      name: string;
      valueType: string;
      unit?: string;
    }>;
    services: Array<{
      id: string;
      name: string;
      semantic: string;
      requestDopRefs: string[];
      positiveResponseDopRefs: string[];
    }>;
    dtcs: Array<{ id: string; code: string; name: string }>;
  }>;
}

export interface OtxOutline {
  kind: "otx";
  document: {
    id: string;
    name: string;
    packageName: string;
    procedures: Array<{ id: string; name: string; execution: string }>;
  };
}

export interface DiagnosticDocument {
  kind: DiagnosticDocumentKind;
  fileName: string;
  source: string;
  sha256: string;
  sizeBytes: number;
  version: string | null;
  profile: string | null;
  outline: OdxOutline | OtxOutline | null;
  validation: DiagnosticDocumentValidation;
  runtimeApplied: boolean;
  requiresRestart: boolean;
}

export interface SavedDiagnosticDocument extends DiagnosticDocument {
  backupFileName: string;
}

export type DiagnosticDocumentSummary = Omit<DiagnosticDocument, "source">;

interface ParsedCandidate {
  catalog: OdxImportCatalog | OtxCatalog | null;
  version: string | null;
  profile: string | null;
  outline: OdxOutline | OtxOutline | null;
  validation: DiagnosticDocumentValidation;
}

function sha256(source: string): string {
  return createHash("sha256").update(source, "utf8").digest("hex");
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Validation failed";
}

function odxOutline(catalog: OdxImportCatalog): OdxOutline {
  return {
    kind: "odx",
    variants: catalog.entities.map((entity) => ({
      id: entity.ref,
      name: entity.name,
      dataObjectProperties: entity.dataObjectProperties.map((dop) => ({
        id: dop.ref,
        name: dop.name,
        valueType: dop.valueType,
        ...(dop.unit === undefined ? {} : { unit: dop.unit }),
      })),
      services: entity.services.map((service) => ({
        id: service.ref,
        name: service.name,
        semantic: service.semantic,
        requestDopRefs: [...service.requestDopRefs],
        positiveResponseDopRefs: [...service.positiveResponseDopRefs],
      })),
      dtcs: entity.faults.map((fault) => ({
        id: fault.ref,
        code: fault.code,
        name: fault.name,
      })),
    })),
  };
}

function otxOutline(catalog: OtxCatalog): OtxOutline {
  return {
    kind: "otx",
    document: {
      id: catalog.documentId,
      name: catalog.documentName,
      packageName: catalog.packageName,
      procedures: catalog.procedures.map((procedure) => ({
        id: procedure.ref,
        name: procedure.name,
        execution: procedure.execution,
      })),
    },
  };
}

export class DiagnosticDocumentWorkspace {
  readonly #paths: DiagnosticDocumentPaths;
  readonly #loadedSha256: Readonly<Partial<Record<DiagnosticDocumentKind, string>>>;
  #writeQueue: Promise<void> = Promise.resolve();

  constructor(
    paths: DiagnosticDocumentPaths,
    loadedSha256: Partial<Record<DiagnosticDocumentKind, string>> = {},
  ) {
    this.#paths = { ...paths };
    this.#loadedSha256 = { ...loadedSha256 };
  }

  async list(): Promise<DiagnosticDocumentSummary[]> {
    const documents = await Promise.all([this.read("odx"), this.read("otx")]);
    return documents.map(({ source: _source, ...summary }) => summary);
  }

  async read(kind: DiagnosticDocumentKind): Promise<DiagnosticDocument> {
    const source = await this.#readSource(kind);
    return this.#inspect(kind, source);
  }

  async validate(
    kind: DiagnosticDocumentKind,
    source: string,
  ): Promise<DiagnosticDocument> {
    return this.#inspect(kind, source);
  }

  async save(
    kind: DiagnosticDocumentKind,
    source: string,
    expectedSha256: string,
  ): Promise<SavedDiagnosticDocument> {
    return this.#serializedWrite(async () => {
      const currentSource = await this.#readSource(kind);
      if (sha256(currentSource) !== expectedSha256) {
        throw new BackendError(
          "conflict",
          `${kind.toUpperCase()} document changed after it was loaded; reload before saving`,
        );
      }

      const candidate = await this.#inspect(kind, source);
      if (!candidate.validation.valid) {
        const detail = candidate.validation.errors
          .map((error) => `${error.scope}: ${error.message}`)
          .join("; ");
        throw new BackendError(
          "invalid_argument",
          `Cannot save invalid ${kind.toUpperCase()} document: ${detail}`,
        );
      }

      const backupFileName = await this.#atomicWrite(
        kind,
        source,
        currentSource,
        expectedSha256,
      );
      const saved = await this.read(kind);
      if (!saved.validation.valid || saved.source !== source) {
        throw new Error(`Saved ${kind.toUpperCase()} document did not reload cleanly`);
      }
      return { ...saved, backupFileName };
    });
  }

  async #inspect(
    kind: DiagnosticDocumentKind,
    source: string,
  ): Promise<DiagnosticDocument> {
    const parsed = await this.#validateCandidate(kind, source);
    const digest = sha256(source);
    const runtimeApplied =
      parsed.validation.valid && this.#loadedSha256[kind] === digest;
    return {
      kind,
      fileName: basename(this.#pathFor(kind)),
      source,
      sha256: digest,
      sizeBytes: Buffer.byteLength(source, "utf8"),
      version: parsed.version,
      profile: parsed.profile,
      outline: parsed.outline,
      validation: parsed.validation,
      runtimeApplied,
      requiresRestart: parsed.validation.valid && !runtimeApplied,
    };
  }

  async #validateCandidate(
    kind: DiagnosticDocumentKind,
    source: string,
  ): Promise<ParsedCandidate> {
    let catalog: OdxImportCatalog | OtxCatalog;
    try {
      catalog =
        kind === "odx"
          ? parseOdxMetadata(source, "ODX editor candidate")
          : parseOtxMetadata(source, "OTX editor candidate");
    } catch (error) {
      return {
        catalog: null,
        version: null,
        profile: null,
        outline: null,
        validation: {
          valid: false,
          documentValid: false,
          projectValid: false,
          validationLevel: "metadata-subset",
          officialXsdValidated: false,
          errors: [{ scope: "document", message: messageOf(error) }],
        },
      };
    }

    const version =
      kind === "odx"
        ? (catalog as OdxImportCatalog).modelVersion
        : (catalog as OtxCatalog).documentVersion;
    const outline =
      kind === "odx"
        ? odxOutline(catalog as OdxImportCatalog)
        : otxOutline(catalog as OtxCatalog);

    try {
      const projectInput = await this.#projectInput(kind, catalog);
      buildDiagnosticProject(projectInput);
      return {
        catalog,
        version,
        profile: catalog.profile,
        outline,
        validation: {
          valid: true,
          documentValid: true,
          projectValid: true,
          validationLevel: "metadata-subset",
          officialXsdValidated: false,
          errors: [],
        },
      };
    } catch (error) {
      return {
        catalog,
        version,
        profile: catalog.profile,
        outline,
        validation: {
          valid: false,
          documentValid: true,
          projectValid: false,
          validationLevel: "metadata-subset",
          officialXsdValidated: false,
          errors: [{ scope: "project", message: this.#safeMessage(error) }],
        },
      };
    }
  }

  async #projectInput(
    kind: DiagnosticDocumentKind,
    candidate: OdxImportCatalog | OtxCatalog,
  ): Promise<OdxOtxProjectInput> {
    const [otherSource, bindingsSource, runtimeSource] = await Promise.all([
      this.#readSource(kind === "odx" ? "otx" : "odx"),
      readSafeTextFile(this.#paths.bindingsPath, MAX_IMPORT_YAML_BYTES, "YAML"),
      readSafeTextFile(this.#paths.runtimePath, MAX_IMPORT_YAML_BYTES, "YAML"),
    ]);
    const other =
      kind === "odx"
        ? parseOtxMetadata(otherSource, basename(this.#paths.otxPath))
        : parseOdxMetadata(otherSource, basename(this.#paths.odxPath));
    const bindings = parseDiagnosticBindings(parseYaml(bindingsSource));
    const runtime = parseRuntimeOverlay(parseYaml(runtimeSource));
    return kind === "odx"
      ? {
          odx: candidate as OdxImportCatalog,
          otx: other as OtxCatalog,
          bindings,
          runtime,
        }
      : {
          odx: other as OdxImportCatalog,
          otx: candidate as OtxCatalog,
          bindings,
          runtime,
        };
  }

  async #readSource(kind: DiagnosticDocumentKind): Promise<string> {
    try {
      return await readSafeTextFile(
        this.#pathFor(kind),
        MAX_IMPORT_XML_BYTES,
        "XML",
      );
    } catch (error) {
      throw new BackendError("invalid_argument", this.#safeMessage(error));
    }
  }

  #safeMessage(error: unknown): string {
    let message = messageOf(error);
    for (const path of Object.values(this.#paths)) {
      message = message.replaceAll(path, basename(path));
    }
    return message;
  }

  #pathFor(kind: DiagnosticDocumentKind): string {
    return kind === "odx" ? this.#paths.odxPath : this.#paths.otxPath;
  }

  async #serializedWrite<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.#writeQueue;
    let release = (): void => undefined;
    this.#writeQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async #atomicWrite(
    kind: DiagnosticDocumentKind,
    source: string,
    previousSource: string,
    expectedSha256: string,
  ): Promise<string> {
    const targetPath = this.#pathFor(kind);
    const targetStat = await lstat(targetPath);
    if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
      throw new BackendError(
        "invalid_argument",
        `${basename(targetPath)} must be a regular XML file and not a symbolic link`,
      );
    }
    const temporaryPath = join(
      dirname(targetPath),
      `.${basename(targetPath)}.${randomUUID()}.tmp`,
    );
    const backupPath = `${targetPath}.bak`;
    const backupTemporaryPath = join(
      dirname(targetPath),
      `.${basename(targetPath)}.${randomUUID()}.backup.tmp`,
    );
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    let backupHandle: Awaited<ReturnType<typeof open>> | undefined;
    let renamed = false;
    let backupRenamed = false;
    try {
      handle = await open(temporaryPath, "wx", targetStat.mode & 0o777);
      await handle.chmod(targetStat.mode & 0o777);
      await handle.writeFile(source, "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;

      backupHandle = await open(
        backupTemporaryPath,
        "wx",
        targetStat.mode & 0o777,
      );
      await backupHandle.chmod(targetStat.mode & 0o777);
      await backupHandle.writeFile(previousSource, "utf8");
      await backupHandle.sync();
      await backupHandle.close();
      backupHandle = undefined;

      const latestSource = await this.#readSource(kind);
      if (sha256(latestSource) !== expectedSha256) {
        throw new BackendError(
          "conflict",
          `${kind.toUpperCase()} document changed while it was being saved; reload and retry`,
        );
      }
      await rename(backupTemporaryPath, backupPath);
      backupRenamed = true;
      await rename(temporaryPath, targetPath);
      renamed = true;
      return basename(backupPath);
    } finally {
      await handle?.close().catch(() => undefined);
      await backupHandle?.close().catch(() => undefined);
      if (!renamed) {
        await unlink(temporaryPath).catch(() => undefined);
      }
      if (!backupRenamed) {
        await unlink(backupTemporaryPath).catch(() => undefined);
      }
    }
  }
}
