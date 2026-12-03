import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  buildDiagnosticProject,
  loadDiagnosticBindings,
  loadOdxMetadata,
  loadOtxMetadata,
  loadRuntimeOverlay,
  parseOdxMetadata,
  parseOtxMetadata,
} from "../../src/backends/odx-otx/index.ts";
import { MAX_IMPORT_YAML_BYTES } from "../../src/backends/odx-otx/safe-file.ts";
import { MAX_IMPORT_XML_BYTES } from "../../src/backends/odx-otx/safe-xml.ts";
import { pathFromRoot } from "../helpers.ts";

const minimalOtx = `<?xml version="1.0"?>
<otx xmlns="http://iso.org/OTX/1.0.0" id="doc" name="Demo" package="demo" version="1.0.0" timestamp="2026-12-04T00:00:00Z">
  <procedures>
    <procedure name="Main" visibility="PUBLIC" id="proc.main">
      <specification/><realisation><flow/></realisation>
    </procedure>
  </procedures>
</otx>`;

async function inputs() {
  const [odx, otx, bindings, runtime] = await Promise.all([
    loadOdxMetadata(pathFromRoot("diagnostics/fixtures/demo.odx-metadata.xml")),
    loadOtxMetadata(pathFromRoot("diagnostics/fixtures/demo.otx-metadata.xml")),
    loadDiagnosticBindings(pathFromRoot("diagnostics/project.yaml")),
    loadRuntimeOverlay(pathFromRoot("diagnostics/runtime/demo.yaml")),
  ]);
  return { odx, otx, bindings, runtime };
}

test("XML import rejects dangerous, oversized, namespaced, and executable inputs", () => {
  assert.throws(
    () =>
      parseOtxMetadata(
        `<!DOCTYPE otx [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>${minimalOtx}`,
      ),
    /forbidden DOCTYPE or ENTITY/,
  );
  assert.throws(
    () => parseOdxMetadata(" ".repeat(MAX_IMPORT_XML_BYTES + 1)),
    /exceeds the maximum XML size/,
  );
  assert.throws(
    () =>
      parseOtxMetadata(
        minimalOtx
          .replace(
            '<otx xmlns="http://iso.org/OTX/1.0.0"',
            '<x:otx xmlns:x="http://iso.org/OTX/1.0.0"',
          )
          .replace("</otx>", "</x:otx>"),
      ),
    /not supported|must be an object/,
  );
  assert.throws(
    () =>
      parseOtxMetadata(
        minimalOtx.replace("<flow/>", "<flow><action id=\"a\"/></flow>"),
      ),
    /executable OTX content not supported/,
  );
  assert.throws(
    () => parseOtxMetadata(minimalOtx.replace("version=\"1.0.0\"", "version=\"2.0.0\"")),
    /unsupported OTX document version/,
  );
});

test("project construction fails closed on broken references and runtime types", async () => {
  const brokenReference = await inputs();
  brokenReference.bindings.entities[0]!.data[0]!.odxDopRef = "DOP.Unknown";
  assert.throws(
    () => buildDiagnosticProject(brokenReference),
    /references unknown id 'DOP.Unknown'/,
  );

  const wrongRuntimeType = await inputs();
  wrongRuntimeType.runtime.components[0]!.values["diagnostic-mode"] = 42;
  assert.throws(
    () => buildDiagnosticProject(wrongRuntimeType),
    /diagnostic-mode.*must be a string/,
  );

  const unknownRuntimeResource = await inputs();
  unknownRuntimeResource.runtime.components[1]!.values["unknown"] = 1;
  assert.throws(
    () => buildDiagnosticProject(unknownRuntimeResource),
    /does not match the imported catalog/,
  );
});

test("ODX metadata import accepts CODED-CONST and VALUE parameters together", async () => {
  const source = await readFile(
    pathFromRoot("diagnostics/fixtures/demo.odx-metadata.xml"),
    "utf8",
  );
  const originalResponse = `<POS-RESPONSE ID="RES.ReadSoc">
            <SHORT-NAME>ReadSocResponse</SHORT-NAME>
            <PARAMS><PARAM xsi:type="VALUE"><SHORT-NAME>Soc</SHORT-NAME><DOP-REF ID-REF="DOP.StateOfCharge"/></PARAM></PARAMS>
          </POS-RESPONSE>`;
  const responseWithCodedConstant = `<POS-RESPONSE ID="RES.ReadSoc">
            <SHORT-NAME>ReadSocResponse</SHORT-NAME>
            <PARAMS>
              <PARAM xsi:type="CODED-CONST">
                <SHORT-NAME>PositiveResponseSid</SHORT-NAME>
                <BYTE-POSITION>0</BYTE-POSITION>
                <CODED-VALUE>98</CODED-VALUE>
                <DIAG-CODED-TYPE BASE-DATA-TYPE="A_UINT8" xsi:type="STANDARD-LENGTH-TYPE">
                  <BIT-LENGTH>8</BIT-LENGTH>
                </DIAG-CODED-TYPE>
              </PARAM>
              <PARAM xsi:type="VALUE">
                <SHORT-NAME>Soc</SHORT-NAME>
                <DOP-REF ID-REF="DOP.StateOfCharge"/>
              </PARAM>
            </PARAMS>
          </POS-RESPONSE>`;
  const sourceWithCodedConstant = source.replace(
    originalResponse,
    responseWithCodedConstant,
  );
  assert.notEqual(sourceWithCodedConstant, source, "fixture replacement must apply");

  const catalog = parseOdxMetadata(sourceWithCodedConstant);
  const battery = catalog.entities.find((entity) => entity.ref === "BV.BatteryEcu");
  const readSoc = battery?.services.find((service) => service.ref === "SVC.ReadSoc");
  assert.deepEqual(readSoc?.positiveResponseDopRefs, ["DOP.StateOfCharge"]);
});

test("ODX metadata import rejects a duplicate document-wide ID", async () => {
  const source = await readFile(
    pathFromRoot("diagnostics/fixtures/demo.odx-metadata.xml"),
    "utf8",
  );
  const duplicateId = source.replace(
    'ID="BV.CentralHpc"',
    'ID="DLC.DemoVehicle"',
  );
  assert.notEqual(duplicateId, source, "fixture replacement must apply");
  assert.throws(
    () => parseOdxMetadata(duplicateId),
    /duplicate global ODX ID 'DLC\.DemoVehicle'/,
  );
});

test("project construction rejects service semantic and DOP placement mismatches", async () => {
  const wrongSemantic = await inputs();
  wrongSemantic.bindings.entities[0]!.data[0]!.readServiceRef =
    "SVC.WriteDiagnosticMode";
  assert.throws(
    () => buildDiagnosticProject(wrongSemantic),
    /semantic 'CURRENTDATA'.*'CONFIGDATA'/,
  );

  const wrongDopPlacement = await inputs();
  wrongDopPlacement.bindings.entities[0]!.data[0]!.odxDopRef =
    "DOP.DiagnosticMode";
  assert.throws(
    () => buildDiagnosticProject(wrongDopPlacement),
    /does not return ODX DOP 'DOP\.DiagnosticMode'/,
  );
});

test("file import rejects symbolic links and oversized YAML", async () => {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), "sovd-odx-otx-"));
  try {
    const targetPath = join(temporaryDirectory, "target.yaml");
    const symbolicLinkPath = join(temporaryDirectory, "bindings.yaml");
    await writeFile(targetPath, "profile: odx-otx-import-v1\n", "utf8");
    await symlink(targetPath, symbolicLinkPath);
    await assert.rejects(
      loadDiagnosticBindings(symbolicLinkPath),
      /must not be a symbolic link/,
    );

    const oversizedRuntimePath = join(temporaryDirectory, "runtime.yaml");
    await writeFile(
      oversizedRuntimePath,
      " ".repeat(MAX_IMPORT_YAML_BYTES + 1),
      "utf8",
    );
    await assert.rejects(
      loadRuntimeOverlay(oversizedRuntimePath),
      /exceeds the maximum YAML size/,
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});
