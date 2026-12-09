import { readFileSync } from "node:fs";

/**
 * NLB's web server sends only its leaf certificate and omits the GoDaddy G2
 * intermediate, which makes Node's normal chain validation fail with
 * UNABLE_TO_VERIFY_LEAF_SIGNATURE. Supply that public intermediate as an
 * additional trust anchor for the NLB website only.
 *
 * Source: http://certificates.godaddy.com/repository/gdig2.crt
 * SHA-256: 97:3A:41:27:6F:FD:01:E0:27:A2:AA:D4:9E:34:C3:78:46:D3:E9:76:FF:6A:62:0B:67:12:E3:38:32:04:1A:A6
 */
export const NLB_WEBSITE_CA_CERTIFICATES = [
  readFileSync(new URL("./certificates/nlb-godaddy-g2.pem", import.meta.url), "utf8"),
] as const;
