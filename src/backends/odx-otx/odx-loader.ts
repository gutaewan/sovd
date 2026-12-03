import type {
  DiagnosticValueType,
  OdxDataObjectProperty,
  OdxEntityDefinition,
  OdxFaultDefinition,
  OdxImportCatalog,
  OdxServiceDefinition,
} from "./model.ts";
import { ODX_MODEL_VERSION, ODX_OTX_IMPORT_PROFILE } from "./model.ts";
import { parseSafeXml, readSafeXmlFile } from "./safe-xml.ts";
import {
  asArray,
  assertOnlyKeys,
  assertUnique,
  optionalString,
  requireMapEntry,
  requireRecord,
  requireString,
} from "./validation.ts";

const XSI_NAMESPACE = "http://www.w3.org/2001/XMLSchema-instance";

interface OdxMessageDefinition {
  ref: string;
  dopRefs: string[];
}

function mapBaseDataType(value: string, path: string): DiagnosticValueType {
  if (value === "A_FLOAT32" || value === "A_FLOAT64") {
    return "number";
  }
  if (/^A_(?:U?INT)(?:8|16|32|64)$/.test(value)) {
    return "integer";
  }
  if (value === "A_ASCIISTRING" || value === "A_UTF8STRING" || value === "A_UNICODE2STRING") {
    return "string";
  }
  if (value === "A_BOOLEAN") {
    return "boolean";
  }
  throw new Error(`${path} uses unsupported ODX BASE-DATA-TYPE '${value}'`);
}

function parseUnitSpec(value: unknown, path: string): Map<string, string> {
  const spec = requireRecord(value, path);
  assertOnlyKeys(spec, ["UNITS"], path);
  const unitsContainer = requireRecord(spec.UNITS, `${path}.UNITS`);
  assertOnlyKeys(unitsContainer, ["UNIT"], `${path}.UNITS`);
  const units = asArray(unitsContainer.UNIT).map((item, index) => {
    const unitPath = `${path}.UNITS.UNIT[${index}]`;
    const record = requireRecord(item, unitPath);
    assertOnlyKeys(record, ["@ID", "SHORT-NAME", "DISPLAY-NAME"], unitPath);
    return {
      ref: requireString(record["@ID"], `${unitPath}.@ID`),
      displayName: requireString(record["DISPLAY-NAME"], `${unitPath}.DISPLAY-NAME`),
    };
  });
  assertUnique(units, (item) => item.ref, `${path}.UNITS`);
  return new Map(units.map((item) => [item.ref, item.displayName]));
}

function parseDop(
  value: unknown,
  units: ReadonlyMap<string, string>,
  path: string,
): OdxDataObjectProperty {
  const record = requireRecord(value, path);
  assertOnlyKeys(
    record,
    [
      "@ID",
      "SHORT-NAME",
      "COMPU-METHOD",
      "DIAG-CODED-TYPE",
      "PHYSICAL-TYPE",
      "UNIT-REF",
    ],
    path,
  );
  const compuMethod = requireRecord(record["COMPU-METHOD"], `${path}.COMPU-METHOD`);
  assertOnlyKeys(compuMethod, ["CATEGORY"], `${path}.COMPU-METHOD`);
  if (requireString(compuMethod.CATEGORY, `${path}.COMPU-METHOD.CATEGORY`) !== "IDENTICAL") {
    throw new Error(`${path} only supports IDENTICAL COMPU-METHOD`);
  }
  const coded = requireRecord(record["DIAG-CODED-TYPE"], `${path}.DIAG-CODED-TYPE`);
  assertOnlyKeys(
    coded,
    ["@BASE-DATA-TYPE", "@xsi:type", "BIT-LENGTH"],
    `${path}.DIAG-CODED-TYPE`,
  );
  if (requireString(coded["@xsi:type"], `${path}.DIAG-CODED-TYPE.@xsi:type`) !== "STANDARD-LENGTH-TYPE") {
    throw new Error(`${path} only supports STANDARD-LENGTH-TYPE DOPs`);
  }
  const bitLength = Number(requireString(coded["BIT-LENGTH"], `${path}.DIAG-CODED-TYPE.BIT-LENGTH`));
  if (!Number.isInteger(bitLength) || bitLength <= 0 || bitLength > 64) {
    throw new Error(`${path}.DIAG-CODED-TYPE.BIT-LENGTH must be an integer from 1 to 64`);
  }
  const physical = requireRecord(record["PHYSICAL-TYPE"], `${path}.PHYSICAL-TYPE`);
  assertOnlyKeys(physical, ["@BASE-DATA-TYPE"], `${path}.PHYSICAL-TYPE`);
  const codedType = mapBaseDataType(
    requireString(coded["@BASE-DATA-TYPE"], `${path}.DIAG-CODED-TYPE.@BASE-DATA-TYPE`),
    `${path}.DIAG-CODED-TYPE`,
  );
  const physicalType = mapBaseDataType(
    requireString(physical["@BASE-DATA-TYPE"], `${path}.PHYSICAL-TYPE.@BASE-DATA-TYPE`),
    `${path}.PHYSICAL-TYPE`,
  );
  if (codedType !== physicalType) {
    throw new Error(`${path} requires matching coded and physical value types`);
  }
  let unit: string | undefined;
  if (record["UNIT-REF"] !== undefined) {
    const unitRef = requireRecord(record["UNIT-REF"], `${path}.UNIT-REF`);
    assertOnlyKeys(unitRef, ["@ID-REF"], `${path}.UNIT-REF`);
    const unitId = requireString(unitRef["@ID-REF"], `${path}.UNIT-REF.@ID-REF`);
    unit = requireMapEntry(units, unitId, `${path}.UNIT-REF`);
  }
  return {
    ref: requireString(record["@ID"], `${path}.@ID`),
    name: requireString(record["SHORT-NAME"], `${path}.SHORT-NAME`),
    valueType: physicalType,
    ...(unit === undefined ? {} : { unit }),
  };
}

function parseDtcDops(value: unknown, path: string): OdxFaultDefinition[] {
  if (value === "" || value === undefined) {
    return [];
  }
  const container = requireRecord(value, path);
  assertOnlyKeys(container, ["DTC-DOP"], path);
  const faults: OdxFaultDefinition[] = [];
  for (const [dopIndex, dopValue] of asArray(container["DTC-DOP"]).entries()) {
    const dopPath = `${path}.DTC-DOP[${dopIndex}]`;
    const dop = requireRecord(dopValue, dopPath);
    assertOnlyKeys(dop, ["@ID", "SHORT-NAME", "DTCS"], dopPath);
    requireString(dop["@ID"], `${dopPath}.@ID`);
    requireString(dop["SHORT-NAME"], `${dopPath}.SHORT-NAME`);
    const dtcs = requireRecord(dop.DTCS, `${dopPath}.DTCS`);
    assertOnlyKeys(dtcs, ["DTC"], `${dopPath}.DTCS`);
    for (const [dtcIndex, dtcValue] of asArray(dtcs.DTC).entries()) {
      const dtcPath = `${dopPath}.DTCS.DTC[${dtcIndex}]`;
      const dtc = requireRecord(dtcValue, dtcPath);
      assertOnlyKeys(
        dtc,
        ["@ID", "SHORT-NAME", "TROUBLE-CODE", "DISPLAY-TROUBLE-CODE", "TEXT"],
        dtcPath,
      );
      const troubleCode = Number(requireString(dtc["TROUBLE-CODE"], `${dtcPath}.TROUBLE-CODE`));
      if (!Number.isInteger(troubleCode) || troubleCode < 0) {
        throw new Error(`${dtcPath}.TROUBLE-CODE must be a non-negative integer`);
      }
      const shortName = requireString(dtc["SHORT-NAME"], `${dtcPath}.SHORT-NAME`);
      faults.push({
        ref: requireString(dtc["@ID"], `${dtcPath}.@ID`),
        code: requireString(dtc["DISPLAY-TROUBLE-CODE"], `${dtcPath}.DISPLAY-TROUBLE-CODE`),
        name: optionalString(dtc.TEXT, `${dtcPath}.TEXT`) ?? shortName,
        troubleCode,
      });
    }
  }
  assertUnique(faults, (item) => item.ref, path);
  return faults;
}

function parseMessage(value: unknown, path: string): OdxMessageDefinition {
  const record = requireRecord(value, path);
  assertOnlyKeys(record, ["@ID", "SHORT-NAME", "PARAMS"], path);
  requireString(record["SHORT-NAME"], `${path}.SHORT-NAME`);
  const dopRefs: string[] = [];
  if (record.PARAMS !== undefined) {
    const params = requireRecord(record.PARAMS, `${path}.PARAMS`);
    assertOnlyKeys(params, ["PARAM"], `${path}.PARAMS`);
    for (const [index, valueParam] of asArray(params.PARAM).entries()) {
      const paramPath = `${path}.PARAMS.PARAM[${index}]`;
      const param = requireRecord(valueParam, paramPath);
      assertOnlyKeys(
        param,
        [
          "@xsi:type",
          "SHORT-NAME",
          "BYTE-POSITION",
          "BIT-POSITION",
          "BYTE-LENGTH",
          "CODED-VALUE",
          "PHYSICAL-DEFAULT-VALUE",
          "DIAG-CODED-TYPE",
          "DOP-REF",
        ],
        paramPath,
      );
      const parameterType = requireString(
        param["@xsi:type"],
        `${paramPath}.@xsi:type`,
      );
      if (
        parameterType !== "VALUE" &&
        parameterType !== "PHYS-CONST" &&
        parameterType !== "CODED-CONST" &&
        parameterType !== "RESERVED"
      ) {
        throw new Error(`${paramPath} uses unsupported ODX PARAM type '${parameterType}'`);
      }
      requireString(param["SHORT-NAME"], `${paramPath}.SHORT-NAME`);
      if (parameterType === "VALUE" || parameterType === "PHYS-CONST") {
        const dopRef = requireRecord(param["DOP-REF"], `${paramPath}.DOP-REF`);
        assertOnlyKeys(dopRef, ["@ID-REF"], `${paramPath}.DOP-REF`);
        dopRefs.push(
          requireString(dopRef["@ID-REF"], `${paramPath}.DOP-REF.@ID-REF`),
        );
      } else if (param["DOP-REF"] !== undefined) {
        throw new Error(`${paramPath}.${parameterType} must not define DOP-REF`);
      }
      if (parameterType === "CODED-CONST") {
        requireString(param["CODED-VALUE"], `${paramPath}.CODED-VALUE`);
        requireRecord(param["DIAG-CODED-TYPE"], `${paramPath}.DIAG-CODED-TYPE`);
      }
      if (parameterType === "RESERVED") {
        requireString(param["BYTE-LENGTH"], `${paramPath}.BYTE-LENGTH`);
      }
    }
  }
  return { ref: requireString(record["@ID"], `${path}.@ID`), dopRefs };
}

function parseService(value: unknown, path: string): OdxServiceDefinition {
  const record = requireRecord(value, path);
  assertOnlyKeys(
    record,
    ["@ID", "@SEMANTIC", "SHORT-NAME", "REQUEST-REF", "POS-RESPONSE-REFS"],
    path,
  );
  const requestRef = requireRecord(record["REQUEST-REF"], `${path}.REQUEST-REF`);
  assertOnlyKeys(requestRef, ["@ID-REF"], `${path}.REQUEST-REF`);
  const positiveContainer = requireRecord(
    record["POS-RESPONSE-REFS"],
    `${path}.POS-RESPONSE-REFS`,
  );
  assertOnlyKeys(positiveContainer, ["POS-RESPONSE-REF"], `${path}.POS-RESPONSE-REFS`);
  const positiveResponseRefs = asArray(positiveContainer["POS-RESPONSE-REF"]).map(
    (item, index) => {
      const refPath = `${path}.POS-RESPONSE-REFS.POS-RESPONSE-REF[${index}]`;
      const ref = requireRecord(item, refPath);
      assertOnlyKeys(ref, ["@ID-REF"], refPath);
      return requireString(ref["@ID-REF"], `${refPath}.@ID-REF`);
    },
  );
  if (positiveResponseRefs.length === 0) {
    throw new Error(`${path} must reference at least one POS-RESPONSE`);
  }
  return {
    ref: requireString(record["@ID"], `${path}.@ID`),
    name: requireString(record["SHORT-NAME"], `${path}.SHORT-NAME`),
    semantic: requireString(record["@SEMANTIC"], `${path}.@SEMANTIC`),
    requestRef: requireString(requestRef["@ID-REF"], `${path}.REQUEST-REF.@ID-REF`),
    positiveResponseRefs,
    requestDopRefs: [],
    positiveResponseDopRefs: [],
  };
}

function parseEntity(value: unknown, units: ReadonlyMap<string, string>, path: string): OdxEntityDefinition {
  const record = requireRecord(value, path);
  assertOnlyKeys(
    record,
    [
      "@ID",
      "SHORT-NAME",
      "DIAG-DATA-DICTIONARY-SPEC",
      "DIAG-COMMS",
      "REQUESTS",
      "POS-RESPONSES",
    ],
    path,
  );
  const dictionary = requireRecord(
    record["DIAG-DATA-DICTIONARY-SPEC"],
    `${path}.DIAG-DATA-DICTIONARY-SPEC`,
  );
  assertOnlyKeys(
    dictionary,
    ["DATA-OBJECT-PROPS", "DTC-DOPS", "UNIT-SPEC"],
    `${path}.DIAG-DATA-DICTIONARY-SPEC`,
  );
  const localUnits =
    dictionary["UNIT-SPEC"] === undefined
      ? units
      : parseUnitSpec(dictionary["UNIT-SPEC"], `${path}.DIAG-DATA-DICTIONARY-SPEC.UNIT-SPEC`);
  const dopContainer = requireRecord(
    dictionary["DATA-OBJECT-PROPS"],
    `${path}.DIAG-DATA-DICTIONARY-SPEC.DATA-OBJECT-PROPS`,
  );
  assertOnlyKeys(dopContainer, ["DATA-OBJECT-PROP"], `${path}.DIAG-DATA-DICTIONARY-SPEC.DATA-OBJECT-PROPS`);
  const dataObjectProperties = asArray(dopContainer["DATA-OBJECT-PROP"]).map(
    (item, index) =>
      parseDop(
        item,
        localUnits,
        `${path}.DIAG-DATA-DICTIONARY-SPEC.DATA-OBJECT-PROPS.DATA-OBJECT-PROP[${index}]`,
      ),
  );
  assertUnique(dataObjectProperties, (item) => item.ref, `${path}.DATA-OBJECT-PROPS`);
  const dopByRef = new Map(dataObjectProperties.map((item) => [item.ref, item]));
  const faults = parseDtcDops(
    dictionary["DTC-DOPS"],
    `${path}.DIAG-DATA-DICTIONARY-SPEC.DTC-DOPS`,
  );
  const requestContainer = requireRecord(record.REQUESTS, `${path}.REQUESTS`);
  assertOnlyKeys(requestContainer, ["REQUEST"], `${path}.REQUESTS`);
  const requests = asArray(requestContainer.REQUEST).map((item, index) =>
    parseMessage(item, `${path}.REQUESTS.REQUEST[${index}]`),
  );
  const responseContainer = requireRecord(record["POS-RESPONSES"], `${path}.POS-RESPONSES`);
  assertOnlyKeys(responseContainer, ["POS-RESPONSE"], `${path}.POS-RESPONSES`);
  const responses = asArray(responseContainer["POS-RESPONSE"]).map((item, index) =>
    parseMessage(item, `${path}.POS-RESPONSES.POS-RESPONSE[${index}]`),
  );
  assertUnique(requests, (item) => item.ref, `${path}.REQUESTS`);
  assertUnique(responses, (item) => item.ref, `${path}.POS-RESPONSES`);
  for (const message of [...requests, ...responses]) {
    for (const dopRef of message.dopRefs) {
      requireMapEntry(dopByRef, dopRef, `${path} message '${message.ref}'`);
    }
  }
  const serviceContainer = requireRecord(record["DIAG-COMMS"], `${path}.DIAG-COMMS`);
  assertOnlyKeys(serviceContainer, ["DIAG-SERVICE"], `${path}.DIAG-COMMS`);
  const parsedServices = asArray(serviceContainer["DIAG-SERVICE"]).map((item, index) =>
    parseService(item, `${path}.DIAG-COMMS.DIAG-SERVICE[${index}]`),
  );
  assertUnique(parsedServices, (item) => item.ref, `${path}.DIAG-COMMS`);
  const requestByRef = new Map(requests.map((item) => [item.ref, item]));
  const responseByRef = new Map(responses.map((item) => [item.ref, item]));
  const services = parsedServices.map((service) => {
    const request = requireMapEntry(
      requestByRef,
      service.requestRef,
      `${path} service '${service.ref}'`,
    );
    const positiveResponses = service.positiveResponseRefs.map((responseRef) =>
      requireMapEntry(
        responseByRef,
        responseRef,
        `${path} service '${service.ref}'`,
      ),
    );
    return {
      ...service,
      requestDopRefs: [...new Set(request.dopRefs)],
      positiveResponseDopRefs: [
        ...new Set(positiveResponses.flatMap((response) => response.dopRefs)),
      ],
    };
  });
  const shortName = requireString(record["SHORT-NAME"], `${path}.SHORT-NAME`);
  return {
    ref: requireString(record["@ID"], `${path}.@ID`),
    shortName,
    name: shortName,
    services,
    dataObjectProperties,
    faults,
  };
}

/**
 * Imports a fail-closed, metadata-only subset using real ODX 2.2 vocabulary.
 * It is not XSD validation and does not establish ASAM/ISO ODX conformance.
 */
export function parseOdxMetadata(source: string, sourceName = "ODX metadata document"): OdxImportCatalog {
  const document = parseSafeXml(source, sourceName);
  assertGloballyUniqueOdxIds(document.root, sourceName);
  assertOnlyKeys(document.root, ["ODX"], sourceName);
  const root = requireRecord(document.root.ODX, `${sourceName}.ODX`);
  assertOnlyKeys(
    root,
    ["@MODEL-VERSION", "@xmlns:xsi", "@xsi:noNamespaceSchemaLocation", "DIAG-LAYER-CONTAINER"],
    `${sourceName}.ODX`,
  );
  const modelVersion = requireString(root["@MODEL-VERSION"], `${sourceName}.ODX.@MODEL-VERSION`);
  if (modelVersion !== ODX_MODEL_VERSION) {
    throw new Error(`${sourceName} uses unsupported ODX MODEL-VERSION '${modelVersion}'`);
  }
  const xsiNamespace = requireString(root["@xmlns:xsi"], `${sourceName}.ODX.@xmlns:xsi`);
  if (xsiNamespace !== XSI_NAMESPACE) {
    throw new Error(`${sourceName} uses unsupported xsi namespace '${xsiNamespace}'`);
  }
  requireString(
    root["@xsi:noNamespaceSchemaLocation"],
    `${sourceName}.ODX.@xsi:noNamespaceSchemaLocation`,
  );
  const layerContainer = requireRecord(
    root["DIAG-LAYER-CONTAINER"],
    `${sourceName}.ODX.DIAG-LAYER-CONTAINER`,
  );
  assertOnlyKeys(layerContainer, ["@ID", "SHORT-NAME", "BASE-VARIANTS"], `${sourceName}.ODX.DIAG-LAYER-CONTAINER`);
  requireString(layerContainer["@ID"], `${sourceName}.ODX.DIAG-LAYER-CONTAINER.@ID`);
  requireString(layerContainer["SHORT-NAME"], `${sourceName}.ODX.DIAG-LAYER-CONTAINER.SHORT-NAME`);
  const variants = requireRecord(
    layerContainer["BASE-VARIANTS"],
    `${sourceName}.ODX.DIAG-LAYER-CONTAINER.BASE-VARIANTS`,
  );
  assertOnlyKeys(variants, ["BASE-VARIANT"], `${sourceName}.ODX.DIAG-LAYER-CONTAINER.BASE-VARIANTS`);
  const entities = asArray(variants["BASE-VARIANT"]).map((item, index) =>
    parseEntity(item, new Map(), `${sourceName}.ODX.DIAG-LAYER-CONTAINER.BASE-VARIANTS.BASE-VARIANT[${index}]`),
  );
  if (entities.length === 0) {
    throw new Error(`${sourceName} must define at least one BASE-VARIANT`);
  }
  assertUnique(entities, (item) => item.ref, `${sourceName}.ODX.BASE-VARIANTS`);
  return {
    profile: ODX_OTX_IMPORT_PROFILE,
    modelVersion,
    sha256: document.sha256,
    entities,
  };
}

function assertGloballyUniqueOdxIds(value: unknown, sourceName: string): void {
  const seen = new Set<string>();
  const visit = (candidate: unknown): void => {
    if (Array.isArray(candidate)) {
      for (const item of candidate) visit(item);
      return;
    }
    if (typeof candidate !== "object" || candidate === null) return;
    const record = candidate as Record<string, unknown>;
    if (record["@ID"] !== undefined) {
      const id = requireString(record["@ID"], `${sourceName}.@ID`);
      if (seen.has(id)) {
        throw new Error(`${sourceName} contains duplicate global ODX ID '${id}'`);
      }
      seen.add(id);
    }
    for (const child of Object.values(record)) visit(child);
  };
  visit(value);
}

export async function loadOdxMetadata(path: string): Promise<OdxImportCatalog> {
  const document = await readSafeXmlFile(path);
  const catalog = parseOdxMetadata(document.source, path);
  if (catalog.sha256 !== document.sha256) {
    throw new Error(`${path} changed while it was being loaded`);
  }
  return catalog;
}
