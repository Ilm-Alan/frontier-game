import { X509Certificate, createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

export interface LanCertificate {
  key: string;
  cert: string;
  caCertificate: string;
  /** Exact DNS/IP names covered by this certificate, also used for LAN origin checks. */
  names: readonly string[];
}
const PRIVATE_IPV4 = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/;

export function lanAddresses(): string[] {
  return [...new Set(Object.values(networkInterfaces()).flatMap(addresses => (addresses ?? [])
    .filter(address => address.family === "IPv4" && !address.internal && PRIVATE_IPV4.test(address.address))
    .map(address => address.address)))].sort();
}

/** macOS's Bonjour name need not equal its Unix hostname. */
export function lanLocalName(): string {
  const name = process.platform === "darwin"
    ? execFileSync("/usr/sbin/scutil", ["--get", "LocalHostName"], { encoding: "utf8" }).trim()
    : hostname().replace(/\.local$/i, "").split(".")[0]!;
  return `${name}.local`;
}

export function certificateNames(addresses: readonly string[], localName: string): string[] {
  if (!addresses.length || addresses.some(address => isIP(address) !== 4 || !PRIVATE_IPV4.test(address)))
    throw new Error("--lan needs a private IPv4 address (10.*, 172.16–31.*, or 192.168.*).");
  const local = localName.toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local$/.test(local))
    throw new Error(`Invalid LAN .local name: ${localName}`);
  return [...new Set([...addresses, "127.0.0.1", "::1", "localhost", local])].sort();
}

/** Exact SAN set, not merely coverage: a changed address must retire the previous certificate. */
export function certificateMatches(cert: X509Certificate, names: readonly string[], now = Date.now()): boolean {
  const actual = cert.subjectAltName?.split(", ").map(name => name.startsWith("DNS:") ? name.slice(4)
    : name.startsWith("IP Address:") ? name.slice(11) : "") ?? [];
  // OpenSSL expands IPv6 in SAN text; use checkIP for that spelling rather than comparing it to ::1.
  const normalized = actual.map(name => isIP(name) === 6 && cert.checkIP("::1") && name === "0:0:0:0:0:0:0:1" ? "::1" : name).sort();
  return normalized.join("\n") === [...names].sort().join("\n") &&
    Date.parse(cert.validFrom) <= now && Date.parse(cert.validTo) > now + 7 * 86400_000;
}

function openssl(args: string[]): void {
  try { execFileSync("openssl", args, { stdio: ["ignore", "pipe", "pipe"] }); }
  catch (error) { throw new Error("LAN certificate generation needs openssl on PATH (macOS includes it).", { cause: error }); }
}
function sameKey(cert: X509Certificate, key: string): boolean {
  return cert.publicKey.export({ type: "spki", format: "pem" }) ===
    createPublicKey(createPrivateKey(key)).export({ type: "spki", format: "pem" });
}

/** Keep the authority stable across DHCP changes, and only expose its public certificate. */
export function ensureLanCertificate(names: readonly string[], directory: string): LanCertificate {
  // Validate before using names in an OpenSSL config, even for non-CLI callers.
  const local = names.find(name => name.endsWith(".local"));
  const expected = certificateNames(names.filter(name => isIP(name) === 4 && name !== "127.0.0.1"), local ?? "");
  if ([...names].sort().join("\n") !== expected.join("\n")) throw new Error("Invalid LAN certificate names.");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const caKey = join(directory, "ca-key.pem"), caPath = join(directory, "frontier-ca.crt");
  const keyPath = join(directory, "server-key.pem"), certPath = join(directory, "server.crt");
  const temporary = mkdtempSync(join(directory, ".issue-"));
  chmodSync(temporary, 0o700);
  try {
    if (existsSync(caKey) !== existsSync(caPath))
      throw new Error(`Incomplete LAN authority in ${directory}; restore its key and certificate, or remove both and trust a new authority.`);
    if (!existsSync(caPath)) {
      const config = join(temporary, "ca.cnf");
      writeFileSync(config, "[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ca\n[dn]\nCN=Frontier LAN Authority\n[ca]\nbasicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n");
      openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "3650", "-config", config,
        "-keyout", join(temporary, "ca-key.pem"), "-out", join(temporary, "frontier-ca.crt")]);
      chmodSync(join(temporary, "ca-key.pem"), 0o600);
      renameSync(join(temporary, "ca-key.pem"), caKey);
      renameSync(join(temporary, "frontier-ca.crt"), caPath);
    }
    const caCertificate = readFileSync(caPath, "utf8"), authority = new X509Certificate(caCertificate);
    if (!authority.ca || !sameKey(authority, readFileSync(caKey, "utf8")) || Date.parse(authority.validTo) <= Date.now() + 366 * 86400_000)
      throw new Error(`LAN authority in ${directory} is invalid or nearing expiry; replace it and trust the new authority on each device.`);
    if (existsSync(keyPath) && existsSync(certPath)) {
      const key = readFileSync(keyPath, "utf8"), cert = readFileSync(certPath, "utf8");
      const leaf = new X509Certificate(cert);
      if (certificateMatches(leaf, names) && leaf.verify(authority.publicKey) && sameKey(leaf, key))
        return { key, cert, caCertificate, names };
    }
    const config = join(temporary, "server.cnf");
    writeFileSync(config, `[req]\nprompt=no\ndistinguished_name=dn\n[dn]\nCN=Frontier LAN\n[server]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid,issuer\nsubjectAltName=${names.map(name => `${isIP(name) ? "IP" : "DNS"}:${name}`).join(",")}\n`);
    openssl(["req", "-new", "-newkey", "rsa:2048", "-nodes", "-sha256", "-config", config,
      "-keyout", join(temporary, "server-key.pem"), "-out", join(temporary, "server.csr")]);
    openssl(["x509", "-req", "-in", join(temporary, "server.csr"), "-CA", caPath, "-CAkey", caKey,
      "-set_serial", `0x${randomBytes(16).toString("hex")}`, "-days", "365", "-sha256", "-extfile", config, "-extensions", "server", "-out", join(temporary, "server.crt")]);
    chmodSync(join(temporary, "server-key.pem"), 0o600);
    renameSync(join(temporary, "server-key.pem"), keyPath);
    renameSync(join(temporary, "server.crt"), certPath);
    return { key: readFileSync(keyPath, "utf8"), cert: readFileSync(certPath, "utf8"), caCertificate, names };
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}
