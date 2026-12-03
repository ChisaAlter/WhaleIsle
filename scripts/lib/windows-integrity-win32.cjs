'use strict';

const path = require('node:path');

const TOKEN_QUERY = 0x0008;
const TOKEN_USER = 1;
const TOKEN_INTEGRITY_LEVEL = 25;
const SE_FILE_OBJECT = 1;
const OWNER_SECURITY_INFORMATION = 0x00000001;
const DACL_SECURITY_INFORMATION = 0x00000004;
const LABEL_SECURITY_INFORMATION = 0x00000010;
const ACL_REVISION = 2;
const LPTR = 0x0040;

const ACE_TYPE_ACCESS_ALLOWED = 0x00;
const ACE_TYPE_MANDATORY_LABEL = 0x11;
const INHERIT_CONTAINER_OBJECT = 0x03;
const NO_WRITE_UP_POLICY = 0x01;
const GRANT_ACCESS = 1;
const TRUSTEE_IS_SID = 0;
const TRUSTEE_IS_USER = 1;
const WRITE_OWNER_ACCESS = 0x00080000;
const CAPABILITY_WRITE_MASK = 0x110156;
const CAPABILITY_SID_PREFIX_RE = /^S-1-4-/i;
const ERROR_ACCESS_DENIED = 5;

const RID_UNTRUSTED = 0x0000;
const RID_LOW = 0x1000;
const RID_MEDIUM = 0x2000;
const RID_HIGH = 0x3000;

/** @type {Readonly<Record<number, number>>} */
const WELL_KNOWN_LABEL_SID = Object.freeze({
  [RID_UNTRUSTED]: 65,
  [RID_LOW]: 66,
  [RID_MEDIUM]: 67,
  [RID_HIGH]: 68,
});

/**
 * @typedef {object} MandatoryLabelInfo
 * @property {number | null} rid
 * @property {number} aceFlags
 */

/**
 * @typedef {object} Win32IntegrityPort
 * @property {() => number} getProcessIntegrityRid
 * @property {(fsPath: string) => MandatoryLabelInfo | null} getMandatoryLabel
 * @property {(fsPath: string, rid: number, options?: { inherit?: boolean }) => void} setMandatoryLabel
 * @property {(fsPath: string) => string[]} listCapabilityGrantSids
 */

/** @type {Win32IntegrityPort | null} */
let cachedKoffiPort = null;

/**
 * @param {string} fsPath
 * @returns {string}
 */
function toWin32LongPath(fsPath) {
  const resolved = path.resolve(fsPath);
  if (resolved.length < 240 || resolved.startsWith('\\\\?\\')) return resolved;
  if (resolved.startsWith('\\\\')) return `\\\\?\\UNC\\${resolved.slice(2)}`;
  return `\\\\?\\${resolved}`;
}

/**
 * @param {any} koffi
 * @param {any} kernel32
 * @param {any} advapi32
 * @returns {any}
 */
function loadWin32Funcs(koffi, kernel32, advapi32) {
  return {
    koffi,
    GetCurrentProcess: kernel32.func('void* __stdcall GetCurrentProcess()'),
    CloseHandle: kernel32.func('int __stdcall CloseHandle(void* hObject)'),
    LocalAlloc: kernel32.func('void* __stdcall LocalAlloc(uint32 uFlags, uintptr uBytes)'),
    LocalFree: kernel32.func('void* __stdcall LocalFree(void* hMem)'),
    OpenProcessToken: advapi32.func('int __stdcall OpenProcessToken(void* ProcessHandle, uint32 DesiredAccess, _Out_ void** TokenHandle)'),
    GetTokenInformation: advapi32.func('int __stdcall GetTokenInformation(void* TokenHandle, uint32 TokenInformationClass, void* TokenInformation, uint32 TokenInformationLength, _Out_ uint32* ReturnLength)'),
    EqualSid: advapi32.func('int __stdcall EqualSid(void* pSid1, void* pSid2)'),
    CopySid: advapi32.func('int __stdcall CopySid(uint32 nDestinationSidLength, void* pDestinationSid, void* pSourceSid)'),
    CreateWellKnownSid: advapi32.func('int __stdcall CreateWellKnownSid(uint32 WellKnownSidType, void* DomainSid, void* pSid, _Inout_ uint32* cbSid)'),
    GetLengthSid: advapi32.func('uint32 __stdcall GetLengthSid(void* pSid)'),
    InitializeAcl: advapi32.func('int __stdcall InitializeAcl(void* pAcl, uint32 nAclLength, uint32 dwAclRevision)'),
    AddMandatoryAce: advapi32.func('int __stdcall AddMandatoryAce(void* pAcl, uint32 dwAclRevision, uint32 AceFlags, uint32 MandatoryPolicy, void* pLabelSid)'),
    GetNamedSecurityInfoW: advapi32.func('uint32 __stdcall GetNamedSecurityInfoW(str16 pObjectName, uint32 ObjectType, uint32 SecurityInfo, _Out_ void** ppsidOwner, void** ppsidGroup, _Out_ void** ppDacl, _Out_ void** ppSacl, _Out_ void** ppSecurityDescriptor)'),
    SetEntriesInAclW: advapi32.func('uint32 __stdcall SetEntriesInAclW(uint32 cCountOfExplicitEntries, void* pListOfExplicitEntries, void* OldAcl, _Out_ void** NewAcl)'),
    SetNamedSecurityInfoW: advapi32.func('uint32 __stdcall SetNamedSecurityInfoW(str16 pObjectName, uint32 ObjectType, uint32 SecurityInfo, void* psidOwner, void* psidGroup, void* pDacl, void* pSacl)'),
  };
}

/**
 * Validate binary SID layout at `buf[offset..]` and return its byte length, or null if truncated/malformed.
 * @param {Buffer} buf
 * @param {number} [offset]
 * @returns {number | null}
 */
function sidByteLength(buf, offset = 0) {
  if (!Buffer.isBuffer(buf) || !Number.isInteger(offset) || offset < 0 || offset + 8 > buf.length) return null;
  const subAuthCount = buf.readUInt8(offset + 1);
  if (subAuthCount < 1) return null;
  const byteLen = 8 + subAuthCount * 4;
  return offset + byteLen <= buf.length ? byteLen : null;
}

/**
 * Read final sub-authority RID directly from a validated binary SID buffer slice.
 * @param {Buffer} buf
 * @param {number} [offset]
 * @returns {number | null}
 */
function readSidLastSubAuthorityFromBuffer(buf, offset = 0) {
  const byteLen = sidByteLength(buf, offset);
  if (byteLen === null) return null;
  return buf.readUInt32LE(offset + byteLen - 4) >>> 0;
}

/**
 * @param {Buffer} sidBuf
 * @returns {string | null}
 */
function decodeSidBuffer(sidBuf) {
  const byteLen = sidByteLength(sidBuf, 0);
  if (byteLen === null) return null;
  const revision = sidBuf.readUInt8(0);
  const subAuthCount = sidBuf.readUInt8(1);
  let authority = 0;
  for (let i = 2; i < 8; i += 1) {
    authority = authority * 256 + sidBuf.readUInt8(i);
  }
  const parts = [`S-${revision}-${authority}`];
  for (let i = 0; i < subAuthCount; i += 1) {
    parts.push(String(sidBuf.readUInt32LE(8 + i * 4)));
  }
  return parts.join('-');
}

/**
 * @param {any} api
 * @param {number} infoClass
 * @returns {Buffer}
 */
function readCurrentProcessTokenInfo(api, infoClass) {
  /** @type {[any]} */
  const tokenOut = [null];
  if (!api.OpenProcessToken(api.GetCurrentProcess(), TOKEN_QUERY, tokenOut) || !tokenOut[0]) {
    throw new Error('OpenProcessToken failed while reading current process token');
  }
  const tokenHandle = tokenOut[0];
  try {
    /** @type {[number]} */
    const needed = [0];
    let buf = Buffer.alloc(128);
    if (!api.GetTokenInformation(tokenHandle, infoClass, buf, buf.length, needed)) {
      if (needed[0] <= buf.length) {
        throw new Error(`GetTokenInformation(${infoClass}) failed`);
      }
      buf = Buffer.alloc(needed[0]);
      if (!api.GetTokenInformation(tokenHandle, infoClass, buf, buf.length, needed)) {
        throw new Error(`GetTokenInformation(${infoClass}) retry failed`);
      }
    }
    return buf;
  } finally {
    api.CloseHandle(tokenHandle);
  }
}

/**
 * Copy the SID referenced by an interior pointer at `buf[0]` into a fresh standalone Buffer.
 * Computing address delta and slicing immediately keeps `buf` anchored and avoids cross-FFI UAF.
 * @param {any} api
 * @param {Buffer} buf
 * @returns {Buffer}
 */
function copyInlineTokenSid(api, buf) {
  const sidPtr = api.koffi.decode(buf, 0, 'void*');
  if (!sidPtr) throw new Error('Token information contains null SID pointer');
  const sidOffset = Number(api.koffi.address(sidPtr) - api.koffi.address(buf));
  const byteLen = sidByteLength(buf, sidOffset);
  if (byteLen === null) {
    throw new Error(`Invalid inline token SID bounds (offset=${sidOffset}, length=${buf.length})`);
  }
  return Buffer.from(buf.subarray(sidOffset, sidOffset + byteLen));
}

/**
 * @param {any} api
 * @returns {number}
 */
function readCurrentProcessRid(api) {
  const buf = readCurrentProcessTokenInfo(api, TOKEN_INTEGRITY_LEVEL);
  const sidCopy = copyInlineTokenSid(api, buf);
  const rid = readSidLastSubAuthorityFromBuffer(sidCopy, 0);
  if (rid === null) throw new Error('Malformed process integrity SID');
  return rid;
}

/**
 * Iterate bounds-checked ACEs in a native Win32 ACL pointer until callback returns true.
 * @param {any} api
 * @param {any} aclPtr
 * @param {(ace: { aceType: number, aceFlags: number, aceSize: number, mask: number, sidBuf: Buffer }) => boolean} onAce
 */
function walkNativeAcl(api, aclPtr, onAce) {
  if (!aclPtr) return;
  const aclSize = api.koffi.decode(aclPtr, 2, 'uint16');
  const aceCount = api.koffi.decode(aclPtr, 4, 'uint16');
  if (aclSize < 8 || aclSize > 1_048_576) return;
  let offset = 8;
  for (let i = 0; i < aceCount; i += 1) {
    if (offset + 8 > aclSize) break;
    const aceType = api.koffi.decode(aclPtr, offset, 'uint8');
    const aceFlags = api.koffi.decode(aclPtr, offset + 1, 'uint8');
    const aceSize = api.koffi.decode(aclPtr, offset + 2, 'uint16');
    if (aceSize < 8 || offset + aceSize > aclSize) break;
    const mask = api.koffi.decode(aclPtr, offset + 4, 'uint32') >>> 0;
    const sidBuf = aceSize > 8
      ? Buffer.from(api.koffi.decode(aclPtr, offset + 8, api.koffi.array('uint8', aceSize - 8)))
      : Buffer.alloc(0);
    if (onAce({ aceType, aceFlags, aceSize, mask, sidBuf })) return;
    offset += aceSize;
  }
}

/**
 * @param {any} api
 * @param {string} fsPath
 * @returns {MandatoryLabelInfo}
 */
function readMandatoryLabelNative(api, fsPath) {
  /** @type {[any]} */
  const ownerOut = [null];
  /** @type {[any]} */
  const daclOut = [null];
  /** @type {[any]} */
  const saclOut = [null];
  /** @type {[any]} */
  const sdOut = [null];
  const rc = api.GetNamedSecurityInfoW(
    toWin32LongPath(fsPath),
    SE_FILE_OBJECT,
    LABEL_SECURITY_INFORMATION,
    ownerOut,
    null,
    daclOut,
    saclOut,
    sdOut,
  );
  if (rc !== 0) {
    throw new Error(`GetNamedSecurityInfoW(LABEL) failed for ${fsPath} (Win32 error ${rc})`);
  }
  try {
    /** @type {MandatoryLabelInfo} */
    let result = { rid: null, aceFlags: 0 };
    walkNativeAcl(api, saclOut[0], ({ aceType, aceFlags, sidBuf }) => {
      if (aceType !== ACE_TYPE_MANDATORY_LABEL) return false;
      const rid = readSidLastSubAuthorityFromBuffer(sidBuf, 0);
      if (rid === null) return false;
      result = { rid, aceFlags };
      return true;
    });
    return result;
  } finally {
    if (sdOut[0]) api.LocalFree(sdOut[0]);
  }
}

/**
 * Copy JS SID bytes into unmanaged LocalAlloc Win32 heap memory so native EXPLICIT_ACCESS_W
 * never holds an address inside a GC-managed V8 Buffer across FFI calls.
 * @param {any} api
 * @param {Buffer} sidBytes
 * @returns {any}
 */
function allocNativeSidCopy(api, sidBytes) {
  const heapSid = api.LocalAlloc(LPTR, sidBytes.length);
  if (!heapSid) throw new Error('LocalAlloc failed for unmanaged SID copy');
  if (!api.CopySid(sidBytes.length, heapSid, sidBytes)) {
    api.LocalFree(heapSid);
    throw new Error('CopySid failed while cloning current user SID');
  }
  return heapSid;
}

/**
 * Pack 48-byte Windows x64 EXPLICIT_ACCESS_W granting WRITE_OWNER to an unmanaged SID pointer.
 * @param {any} api
 * @param {any} heapSid
 * @param {boolean} inherit
 * @returns {Buffer}
 */
function packWriteOwnerExplicitAccess(api, heapSid, inherit) {
  const ea = Buffer.alloc(48);
  ea.writeUInt32LE(WRITE_OWNER_ACCESS, 0);
  ea.writeUInt32LE(GRANT_ACCESS, 4);
  ea.writeUInt32LE(inherit ? INHERIT_CONTAINER_OBJECT : 0, 8);
  ea.writeUInt32LE(0, 24);
  ea.writeUInt32LE(TRUSTEE_IS_SID, 28);
  ea.writeUInt32LE(TRUSTEE_IS_USER, 32);
  ea.writeBigUInt64LE(BigInt(api.koffi.address(heapSid)), 40);
  return ea;
}

/**
 * Grant minimal WRITE_OWNER (0x00080000) to the current token user ONLY when
 * they already own the object and carry an explicit non-null DACL.
 * @param {any} api
 * @param {string} winPath
 * @param {boolean} inherit
 * @returns {boolean}
 */
function grantOwnerWriteOwnerNative(api, winPath, inherit) {
  if (api.koffi.sizeof('void*') !== 8) {
    throw new Error('grantOwnerWriteOwnerNative requires a 64-bit Win32 pointer size');
  }
  const userSidBytes = copyInlineTokenSid(api, readCurrentProcessTokenInfo(api, TOKEN_USER));
  const heapSid = allocNativeSidCopy(api, userSidBytes);
  /** @type {[any]} */
  const ownerOut = [null];
  /** @type {[any]} */
  const daclOut = [null];
  /** @type {[any]} */
  const saclOut = [null];
  /** @type {[any]} */
  const sdOut = [null];
  try {
    const rcGet = api.GetNamedSecurityInfoW(
      winPath,
      SE_FILE_OBJECT,
      OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
      ownerOut,
      null,
      daclOut,
      saclOut,
      sdOut,
    );
    if (rcGet !== 0 || !ownerOut[0] || !daclOut[0] || api.EqualSid(ownerOut[0], heapSid) === 0) {
      return false;
    }
    const ea = packWriteOwnerExplicitAccess(api, heapSid, inherit);
    /** @type {[any]} */
    const newAclOut = [null];
    const rcMerge = api.SetEntriesInAclW(1, ea, daclOut[0], newAclOut);
    if (rcMerge !== 0 || !newAclOut[0]) {
      if (newAclOut[0]) api.LocalFree(newAclOut[0]);
      return false;
    }
    try {
      const rcDacl = api.SetNamedSecurityInfoW(
        winPath,
        SE_FILE_OBJECT,
        DACL_SECURITY_INFORMATION,
        null,
        null,
        newAclOut[0],
        null,
      );
      return rcDacl === 0;
    } finally {
      api.LocalFree(newAclOut[0]);
    }
  } finally {
    if (sdOut[0]) api.LocalFree(sdOut[0]);
    api.LocalFree(heapSid);
  }
}

/**
 * @param {any} api
 * @param {string} fsPath
 * @param {number} rid
 * @param {{ inherit?: boolean }} [options]
 */
function writeMandatoryLabelNative(api, fsPath, rid, options = {}) {
  const wellKnownType = WELL_KNOWN_LABEL_SID[rid];
  if (wellKnownType === undefined) {
    throw new Error(`Unsupported Windows mandatory label RID: 0x${rid.toString(16).toUpperCase()}`);
  }
  const sidBuf = Buffer.alloc(68);
  /** @type {[number]} */
  const cbSid = [sidBuf.length];
  if (!api.CreateWellKnownSid(wellKnownType, null, sidBuf, cbSid)) {
    throw new Error(`CreateWellKnownSid(${wellKnownType}) failed`);
  }
  const aclSize = 8 + 8 + api.GetLengthSid(sidBuf);
  const aclBuf = Buffer.alloc(aclSize);
  if (!api.InitializeAcl(aclBuf, aclSize, ACL_REVISION)) {
    throw new Error('InitializeAcl failed while constructing mandatory label SACL');
  }
  const inherit = Boolean(options.inherit);
  if (!api.AddMandatoryAce(aclBuf, ACL_REVISION, inherit ? INHERIT_CONTAINER_OBJECT : 0, NO_WRITE_UP_POLICY, sidBuf)) {
    throw new Error('AddMandatoryAce failed while constructing mandatory label SACL');
  }
  const winPath = toWin32LongPath(fsPath);
  let rc = api.SetNamedSecurityInfoW(winPath, SE_FILE_OBJECT, LABEL_SECURITY_INFORMATION, null, null, null, aclBuf);
  if (rc === ERROR_ACCESS_DENIED && grantOwnerWriteOwnerNative(api, winPath, inherit)) {
    rc = api.SetNamedSecurityInfoW(winPath, SE_FILE_OBJECT, LABEL_SECURITY_INFORMATION, null, null, null, aclBuf);
  }
  if (rc !== 0) {
    throw new Error(`SetNamedSecurityInfoW(LABEL) failed for ${fsPath} (Win32 error ${rc})`);
  }
}

/**
 * @param {any} api
 * @param {string} fsPath
 * @returns {string[]}
 */
function listCapabilityGrantSidsNative(api, fsPath) {
  /** @type {[any]} */
  const ownerOut = [null];
  /** @type {[any]} */
  const daclOut = [null];
  /** @type {[any]} */
  const saclOut = [null];
  /** @type {[any]} */
  const sdOut = [null];
  const rc = api.GetNamedSecurityInfoW(
    toWin32LongPath(fsPath),
    SE_FILE_OBJECT,
    DACL_SECURITY_INFORMATION,
    ownerOut,
    null,
    daclOut,
    saclOut,
    sdOut,
  );
  if (rc !== 0) {
    throw new Error(`GetNamedSecurityInfoW(DACL) failed for ${fsPath} (Win32 error ${rc})`);
  }
  try {
    /** @type {Set<string>} */
    const sids = new Set();
    walkNativeAcl(api, daclOut[0], ({ aceType, mask, sidBuf }) => {
      if (aceType === ACE_TYPE_ACCESS_ALLOWED && mask === CAPABILITY_WRITE_MASK) {
        const sidText = decodeSidBuffer(sidBuf);
        if (sidText && CAPABILITY_SID_PREFIX_RE.test(sidText)) sids.add(sidText);
      }
      return false;
    });
    return [...sids];
  } finally {
    if (sdOut[0]) api.LocalFree(sdOut[0]);
  }
}

/**
 * Return the lazy singleton koffi Win32 integrity port.
 * @returns {Win32IntegrityPort}
 */
function getKoffiPort() {
  if (cachedKoffiPort) return cachedKoffiPort;
  const koffi = require('koffi');
  const api = loadWin32Funcs(koffi, koffi.load('kernel32.dll'), koffi.load('advapi32.dll'));
  cachedKoffiPort = {
    getProcessIntegrityRid: () => readCurrentProcessRid(api),
    getMandatoryLabel: (fsPath) => readMandatoryLabelNative(api, fsPath),
    setMandatoryLabel: (fsPath, rid, options) => writeMandatoryLabelNative(api, fsPath, rid, options),
    listCapabilityGrantSids: (fsPath) => listCapabilityGrantSidsNative(api, fsPath),
  };
  return cachedKoffiPort;
}

module.exports = {
  getKoffiPort,
  toWin32LongPath,
};
