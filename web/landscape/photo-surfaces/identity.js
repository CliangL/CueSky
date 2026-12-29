import { sha256 } from "@noble/hashes/sha2.js";

export function samePhoto(map, data) {
  if (
    !data ||
    !map?.native ||
    map.manifest?.version !== 2 ||
    !map.manifest.capabilities.materials ||
    data.source !== map.hash ||
    map.revision !== data.revision ||
    data.width !== map.width ||
    data.height !== map.height
  )
    throw Error("Photo attachment does not belong to this scene revision");
}

export async function checkBytes(bytes, sha) {
  if (
    !(bytes instanceof Uint8Array) ||
    !bytes.length ||
    !/^[a-f0-9]{64}$/.test(sha)
  )
    throw Error("Invalid attachment");
  const digest = globalThis.crypto?.subtle ? new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)) : sha256(bytes);
  if (
    Array.from(digest, (x) => x.toString(16).padStart(2, "0")).join("") !== sha
  )
    throw Error("Attachment digest mismatch");
}
