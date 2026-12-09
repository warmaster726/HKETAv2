import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test, type TestContext } from "node:test";

const execFileAsync = promisify(execFile);
const railBuilder = fileURLToPath(new URL("../build-rail-index.py", import.meta.url));
const certificateUrl = new URL("../lib/certificates/hkpost-ecert-ssl-ca-3-17.pem", import.meta.url);

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/tls-chain/${name}`, import.meta.url), "utf8");
}

async function tempDirectory(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "hkbus-rail-tls-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("the scoped iGeoCom CA is the expected Hongkong Post SSL CA", () => {
  const certificate = new X509Certificate(readFileSync(certificateUrl));
  assert.match(certificate.subject, /CN=Hongkong Post e-Cert SSL CA 3 - 17/);
  assert.equal(
    certificate.fingerprint256,
    "CB:73:0C:3A:5F:E9:58:B8:BD:C5:B3:63:89:2C:9F:53:0B:33:F9:8A:43:CE:3C:25:78:FC:E0:96:B4:AE:23:3C",
  );
});

test("the Python rail downloader repairs only the scoped incomplete chain", async (t) => {
  const directory = await tempDirectory(t);
  const additionalCa = join(directory, "additional-ca.pem");
  await writeFile(additionalCa, `${fixture("intermediate.pem")}\n${fixture("root.pem")}\n`);

  const server = createServer(
    { cert: fixture("leaf.pem"), key: fixture("leaf.key") },
    (_request, response) => {
      response.writeHead(200, { "content-type": "application/octet-stream" });
      response.end("leaf-only chain repaired");
    },
  );
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `https://127.0.0.1:${address.port}/igeocom`;
  const python = String.raw`
import importlib.util
import pathlib
import sys

spec = importlib.util.spec_from_file_location("build_rail_index", sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
try:
    module.download(sys.argv[2])
except Exception:
    pass
else:
    raise SystemExit("default trust unexpectedly accepted a leaf-only chain")
payload = module.download(sys.argv[2], additional_ca=pathlib.Path(sys.argv[3]))
if payload != b"leaf-only chain repaired":
    raise SystemExit(f"unexpected payload: {payload!r}")
print("additional-ca-ok")
`;
  const { stdout } = await execFileAsync(
    "python3",
    ["-c", python, railBuilder, url, additionalCa],
    {
      env: {
        ...process.env,
        NO_PROXY: "127.0.0.1,localhost",
        no_proxy: "127.0.0.1,localhost",
      },
    },
  );
  assert.match(stdout, /additional-ca-ok/);
});
