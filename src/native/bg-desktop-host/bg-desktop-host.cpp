#define SECURITY_WIN32
#include <windows.h>
#include <ole2.h>
#include <olectl.h>
#include <ocidl.h>
#include <wtsapi32.h>
#include <wincred.h>
#include <ntsecapi.h>
#include <security.h>
#include <sddl.h>
#include <userenv.h>
#include <shellapi.h>
#include <comdef.h>

#import "C:\\Windows\\System32\\mstscax.dll" raw_interfaces_only named_guids rename("GetObject", "RdpGetObject")

#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr UINT WM_APP_VISIBILITY = WM_APP + 10;
constexpr UINT WM_APP_FOCUS = WM_APP + 11;
constexpr UINT WM_APP_DISCONNECT = WM_APP + 12;
constexpr UINT WM_APP_QUIT = WM_APP + 13;
constexpr UINT WM_APP_PARENT_DIED = WM_APP + 14;

enum VisibilityMode : int {
  kVisPip = 0,
  kVisNormal = 1,
  kVisMinimized = 2,
  kVisHidden = 3,
};

enum class AuthMode { kCredUi, kSso, kRdpUi };

std::mutex g_stdoutMu;

std::string WideToUtf8(const std::wstring& w) {
  if (w.empty()) return {};
  int len = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
  if (len <= 0) return {};
  std::string out(static_cast<size_t>(len), '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), out.data(), len, nullptr, nullptr);
  return out;
}

std::string JsonEscape(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  out.push_back('"');
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned>(c));
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  out.push_back('"');
  return out;
}

std::string JsonEscapeW(const std::wstring& w) {
  return JsonEscape(WideToUtf8(w));
}

std::string FormatHex32(uint32_t v) {
  char buf[16];
  std::snprintf(buf, sizeof(buf), "0x%08X", v);
  return std::string(buf);
}

void EmitJsonLine(const std::string& json) {
  std::lock_guard<std::mutex> lock(g_stdoutMu);
  std::cout << json << "\n" << std::flush;
}

std::wstring GetSelfExePath() {
  wchar_t buf[MAX_PATH]{};
  GetModuleFileNameW(nullptr, buf, static_cast<DWORD>(std::size(buf)));
  return std::wstring(buf);
}

std::wstring QuoteArg(const std::wstring& arg) {
  std::wstring out = L"\"";
  for (wchar_t c : arg) {
    if (c == L'"') out += L"\\\"";
    else out.push_back(c);
  }
  out.push_back(L'"');
  return out;
}

bool IsCurrentProcessElevated() {
  HANDLE hToken = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &hToken)) return false;
  TOKEN_ELEVATION elev{};
  DWORD len = 0;
  const BOOL ok = GetTokenInformation(hToken, TokenElevation, &elev, sizeof(elev), &len);
  CloseHandle(hToken);
  return ok && elev.TokenIsElevated != 0;
}

struct RegDwordValue {
  bool exists = false;
  DWORD value = 0;
  LSTATUS status = ERROR_SUCCESS;

  std::string ToJson() const {
    if (!exists) return "null";
    return std::to_string(value);
  }
};

RegDwordValue ReadRegDword(HKEY root, const wchar_t* subKey, const wchar_t* valueName) {
  RegDwordValue res;
  HKEY hKey = nullptr;
  res.status = RegOpenKeyExW(root, subKey, 0, KEY_READ, &hKey);
  if (res.status != ERROR_SUCCESS) return res;
  DWORD type = 0;
  DWORD data = 0;
  DWORD size = sizeof(data);
  res.status = RegQueryValueExW(hKey, valueName, nullptr, &type, reinterpret_cast<LPBYTE>(&data), &size);
  if (res.status == ERROR_SUCCESS && (type == REG_DWORD || type == REG_DWORD_BIG_ENDIAN)) {
    res.exists = true;
    res.value = data;
  }
  RegCloseKey(hKey);
  return res;
}

bool RegKeyExists(HKEY root, const wchar_t* subKey) {
  HKEY hKey = nullptr;
  const LSTATUS st = RegOpenKeyExW(root, subKey, 0, KEY_READ, &hKey);
  if (st == ERROR_SUCCESS) {
    RegCloseKey(hKey);
    return true;
  }
  return false;
}

LSTATUS WriteRegDword(HKEY root, const wchar_t* subKey, const wchar_t* valueName, DWORD value) {
  HKEY hKey = nullptr;
  LSTATUS st = RegCreateKeyExW(root, subKey, 0, nullptr, 0, KEY_SET_VALUE, nullptr, &hKey, nullptr);
  if (st != ERROR_SUCCESS) return st;
  st = RegSetValueExW(hKey, valueName, 0, REG_DWORD, reinterpret_cast<const BYTE*>(&value), sizeof(value));
  RegCloseKey(hKey);
  return st;
}

LSTATUS DeleteRegValue(HKEY root, const wchar_t* subKey, const wchar_t* valueName) {
  HKEY hKey = nullptr;
  LSTATUS st = RegOpenKeyExW(root, subKey, 0, KEY_SET_VALUE, &hKey);
  if (st != ERROR_SUCCESS) return st;
  st = RegDeleteValueW(hKey, valueName);
  RegCloseKey(hKey);
  return st;
}

struct SlDwordResult {
  bool ok = false;
  HRESULT hr = E_FAIL;
  DWORD value = 0;
};

SlDwordResult QuerySlDword(const wchar_t* valueName) {
  SlDwordResult res;
  HMODULE slc = LoadLibraryW(L"slc.dll");
  if (!slc) {
    res.hr = HRESULT_FROM_WIN32(GetLastError());
    return res;
  }
  using FnSLGetWindowsInformationDWORD = HRESULT(WINAPI*)(PCWSTR, DWORD*);
  auto fn = reinterpret_cast<FnSLGetWindowsInformationDWORD>(GetProcAddress(slc, "SLGetWindowsInformationDWORD"));
  if (!fn) {
    res.hr = HRESULT_FROM_WIN32(GetLastError());
    FreeLibrary(slc);
    return res;
  }
  DWORD val = 0;
  res.hr = fn(valueName, &val);
  res.ok = SUCCEEDED(res.hr);
  res.value = val;
  FreeLibrary(slc);
  return res;
}

std::string ProductTypeName(DWORD pt) {
  switch (pt) {
    case 0x30: return "PRODUCT_PROFESSIONAL";
    case 0x31: return "PRODUCT_PROFESSIONAL_N";
    case 0x65: return "PRODUCT_CORE";
    case 0x63: return "PRODUCT_CORE_COUNTRYSPECIFIC";
    case 0x64: return "PRODUCT_CORE_SINGLELANGUAGE";
    case 0x62: return "PRODUCT_CORE_N";
    case 0x04: return "PRODUCT_ENTERPRISE";
    case 0x79: return "PRODUCT_EDUCATION";
    case 0xA1: return "PRODUCT_PRO_WORKSTATION";
    default: return "PRODUCT_" + FormatHex32(pt);
  }
}

struct TermServiceStatus {
  bool queryOk = false;
  DWORD state = 0;
  std::string stateName = "Unknown";
  DWORD startType = 0xFFFFFFFF;
  std::string startTypeName = "Unknown";
  DWORD error = 0;
};

std::string ServiceStateName(DWORD s) {
  switch (s) {
    case SERVICE_STOPPED: return "STOPPED";
    case SERVICE_START_PENDING: return "START_PENDING";
    case SERVICE_STOP_PENDING: return "STOP_PENDING";
    case SERVICE_RUNNING: return "RUNNING";
    case SERVICE_CONTINUE_PENDING: return "CONTINUE_PENDING";
    case SERVICE_PAUSE_PENDING: return "PAUSE_PENDING";
    case SERVICE_PAUSED: return "PAUSED";
    default: return "UNKNOWN";
  }
}

std::string ServiceStartTypeName(DWORD s) {
  switch (s) {
    case SERVICE_AUTO_START: return "AUTO_START";
    case SERVICE_DEMAND_START: return "DEMAND_START";
    case SERVICE_DISABLED: return "DISABLED";
    case SERVICE_BOOT_START: return "BOOT_START";
    case SERVICE_SYSTEM_START: return "SYSTEM_START";
    default: return "UNKNOWN";
  }
}

TermServiceStatus QueryTermServiceStatus() {
  TermServiceStatus r;
  SC_HANDLE scm = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
  if (!scm) {
    r.error = GetLastError();
    return r;
  }
  SC_HANDLE svc = OpenServiceW(scm, L"TermService", SERVICE_QUERY_STATUS | SERVICE_QUERY_CONFIG);
  if (!svc) {
    r.error = GetLastError();
    CloseServiceHandle(scm);
    return r;
  }
  SERVICE_STATUS_PROCESS ssp{};
  DWORD bytes = 0;
  if (QueryServiceStatusEx(svc, SC_STATUS_PROCESS_INFO, reinterpret_cast<LPBYTE>(&ssp), sizeof(ssp), &bytes)) {
    r.queryOk = true;
    r.state = ssp.dwCurrentState;
    r.stateName = ServiceStateName(r.state);
  } else {
    r.error = GetLastError();
  }
  DWORD cfgBytes = 0;
  QueryServiceConfigW(svc, nullptr, 0, &cfgBytes);
  if (cfgBytes > 0) {
    std::vector<uint8_t> buf(cfgBytes);
    auto* cfg = reinterpret_cast<QUERY_SERVICE_CONFIGW*>(buf.data());
    if (QueryServiceConfigW(svc, cfg, cfgBytes, &cfgBytes)) {
      r.startType = cfg->dwStartType;
      r.startTypeName = ServiceStartTypeName(r.startType);
    }
  }
  CloseServiceHandle(svc);
  CloseServiceHandle(scm);
  return r;
}

std::wstring LsaUnicodeToWstring(const LSA_UNICODE_STRING& u) {
  if (!u.Buffer || u.Length == 0) return {};
  return std::wstring(u.Buffer, u.Length / sizeof(wchar_t));
}

struct LogonInfo {
  bool ok = false;
  std::wstring authPackage;
  std::wstring logonDomain;
  std::wstring userName;
  ULONG logonType = 0;
  std::wstring samName;
  std::wstring upn;
};

LogonInfo QueryCurrentLogonInfo() {
  LogonInfo info;
  wchar_t sam[256]{};
  ULONG samLen = static_cast<ULONG>(std::size(sam));
  if (GetUserNameExW(NameSamCompatible, sam, &samLen)) info.samName = sam;
  wchar_t upn[256]{};
  ULONG upnLen = static_cast<ULONG>(std::size(upn));
  if (GetUserNameExW(NameUserPrincipal, upn, &upnLen)) info.upn = upn;

  HANDLE hToken = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &hToken)) return info;
  TOKEN_STATISTICS stats{};
  DWORD len = 0;
  if (GetTokenInformation(hToken, TokenStatistics, &stats, sizeof(stats), &len)) {
    PSECURITY_LOGON_SESSION_DATA data = nullptr;
    if (LsaGetLogonSessionData(&stats.AuthenticationId, &data) == 0 && data) {
      info.ok = true;
      info.authPackage = LsaUnicodeToWstring(data->AuthenticationPackage);
      info.logonDomain = LsaUnicodeToWstring(data->LogonDomain);
      info.userName = LsaUnicodeToWstring(data->UserName);
      info.logonType = data->LogonType;
      LsaFreeReturnBuffer(data);
    }
  }
  CloseHandle(hToken);
  return info;
}

int RunPrecheck() {
  using FnRtlGetVersion = LONG(WINAPI*)(PRTL_OSVERSIONINFOW);
  RTL_OSVERSIONINFOEXW osv{};
  osv.dwOSVersionInfoSize = sizeof(osv);
  if (HMODULE ntdll = GetModuleHandleW(L"ntdll.dll")) {
    auto fnRtl = reinterpret_cast<FnRtlGetVersion>(GetProcAddress(ntdll, "RtlGetVersion"));
    if (fnRtl) fnRtl(reinterpret_cast<PRTL_OSVERSIONINFOW>(&osv));
  }

  DWORD productType = 0;
  GetProductInfo(osv.dwMajorVersion, osv.dwMinorVersion, osv.wServicePackMajor, osv.wServicePackMinor, &productType);

  const auto slChild =
      QuerySlDword(L"TerminalServices-RemoteConnectionManager-ce0ad219-4670-4988-98fb-89b14c2f072b-MaxSessions");
  const auto slAgent =
      QuerySlDword(L"TerminalServices-RemoteConnectionManager-cd051c59-3fe7-499c-9b66-02d99dbd8d3b-MaxSessions");

  BOOL childEnabled = FALSE;
  const BOOL childEnabledQueryOk = WTSIsChildSessionsEnabled(&childEnabled);

  DWORD currentSid = 0;
  ProcessIdToSessionId(GetCurrentProcessId(), &currentSid);

  DWORD childSid = 0xFFFFFFFF;
  const BOOL hasChildSid = WTSGetChildSessionId(&childSid);
  const DWORD childSidErr = hasChildSid ? 0 : GetLastError();

  const auto termSvc = QueryTermServiceStatus();
  const auto fDenyChild = ReadRegDword(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Terminal Server", L"fDenyChildConnections");
  const auto fDenyTs = ReadRegDword(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Terminal Server", L"fDenyTSConnections");
  const auto fSingle = ReadRegDword(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Terminal Server", L"fSingleSessionPerUser");
  const auto limitBlank = ReadRegDword(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Lsa", L"LimitBlankPasswordUse");
  const auto pwdLess = ReadRegDword(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\PasswordLess\\Device", L"DevicePasswordLessBuildVersion");
  const auto vbs = ReadRegDword(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\DeviceGuard", L"EnableVirtualizationBasedSecurity");
  const auto dgLsaCfg = ReadRegDword(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\DeviceGuard", L"LsaCfgFlags");
  const auto lsaCfg = ReadRegDword(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Lsa", L"LsaCfgFlags");
  const auto cgScenario = ReadRegDword(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\DeviceGuard\\Scenarios\\CredentialGuard", L"Enabled");
  const bool gpoCredDelegPresent = RegKeyExists(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Policies\\Microsoft\\Windows\\CredentialsDelegation");
  const auto gpoAllowDef = ReadRegDword(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Policies\\Microsoft\\Windows\\CredentialsDelegation", L"AllowDefaultCredentials");
  const auto gpoConcatDef = ReadRegDword(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Policies\\Microsoft\\Windows\\CredentialsDelegation", L"ConcatenateDefaults_AllowDefault");
  const auto hkcuSuppressMin = ReadRegDword(HKEY_CURRENT_USER, L"Software\\Microsoft\\Terminal Server Client", L"RemoteDesktop_SuppressWhenMinimized");
  const auto hklmSuppressMin = ReadRegDword(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Microsoft\\Terminal Server Client", L"RemoteDesktop_SuppressWhenMinimized");

  const auto logon = QueryCurrentLogonInfo();
  const bool elevated = IsCurrentProcessElevated();

  std::vector<std::string> reasons;
  if (!slChild.ok || slChild.value == 0) {
    reasons.push_back("SKU does not license RDP Child Sessions (Home/Core edition)");
  }
  if (!childEnabledQueryOk || !childEnabled) {
    reasons.push_back("Child sessions currently disabled (first enable typically hits RequirePasswordOrReboot boundary)");
  }
  if ((vbs.exists && vbs.value != 0) || (dgLsaCfg.exists && dgLsaCfg.value != 0) ||
      (lsaCfg.exists && lsaCfg.value != 0) || (cgScenario.exists && cgScenario.value != 0)) {
    reasons.push_back("VBS / Credential Guard active or configured (blocks default credential delegation)");
  }
  if (pwdLess.exists && pwdLess.value == 2) {
    reasons.push_back("DevicePasswordLessBuildVersion=2 (Windows Hello passwordless mode active)");
  }
  if (_wcsicmp(logon.authPackage.c_str(), L"CloudAP") == 0 || _wcsicmp(logon.authPackage.c_str(), L"Negotiate") == 0) {
    reasons.push_back("CloudAP / NGC / modern interactive logon token may lack delegatable password");
  }
  if (limitBlank.exists && limitBlank.value != 0) {
    reasons.push_back("LimitBlankPasswordUse=1 (blank local passwords cannot log on via RDP loopback)");
  }
  if (gpoCredDelegPresent && gpoAllowDef.exists && (!gpoConcatDef.exists || gpoConcatDef.value == 0)) {
    reasons.push_back("CredentialsDelegation GPO overrides PolicyDefaults without ConcatenateDefaults_AllowDefault=1");
  }

  std::ostringstream os;
  os << "{\n";
  os << "  \"os_version\": \"" << osv.dwMajorVersion << "." << osv.dwMinorVersion << "." << osv.dwBuildNumber << "\",\n";
  os << "  \"os_build\": " << osv.dwBuildNumber << ",\n";
  os << "  \"product_type\": " << productType << ",\n";
  os << "  \"product_type_name\": " << JsonEscape(ProductTypeName(productType)) << ",\n";
  os << "  \"sl_child_max_sessions\": " << (slChild.ok ? std::to_string(slChild.value) : "null") << ",\n";
  os << "  \"sl_child_hr\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(slChild.hr))) << ",\n";
  os << "  \"sl_agent_max_sessions\": " << (slAgent.ok ? std::to_string(slAgent.value) : "null") << ",\n";
  os << "  \"sl_agent_hr\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(slAgent.hr))) << ",\n";
  os << "  \"wts_child_sessions_enabled\": " << ((childEnabledQueryOk && childEnabled) ? "true" : "false") << ",\n";
  os << "  \"current_session_id\": " << currentSid << ",\n";
  os << "  \"child_session_id\": " << ((hasChildSid && childSid != 0xFFFFFFFF) ? std::to_string(childSid) : "null") << ",\n";
  os << "  \"child_session_query_error\": " << childSidErr << ",\n";
  os << "  \"term_service\": {\"query_ok\":" << (termSvc.queryOk ? "true" : "false")
     << ",\"state\":" << termSvc.state << ",\"state_name\":" << JsonEscape(termSvc.stateName)
     << ",\"start_type\":" << termSvc.startType << ",\"start_type_name\":" << JsonEscape(termSvc.startTypeName) << "},\n";
  os << "  \"registry\": {\n";
  os << "    \"fDenyChildConnections\": " << fDenyChild.ToJson() << ",\n";
  os << "    \"fDenyTSConnections\": " << fDenyTs.ToJson() << ",\n";
  os << "    \"fSingleSessionPerUser\": " << fSingle.ToJson() << ",\n";
  os << "    \"LimitBlankPasswordUse\": " << limitBlank.ToJson() << ",\n";
  os << "    \"DevicePasswordLessBuildVersion\": " << pwdLess.ToJson() << ",\n";
  os << "    \"EnableVirtualizationBasedSecurity\": " << vbs.ToJson() << ",\n";
  os << "    \"DeviceGuard_LsaCfgFlags\": " << dgLsaCfg.ToJson() << ",\n";
  os << "    \"Lsa_LsaCfgFlags\": " << lsaCfg.ToJson() << ",\n";
  os << "    \"CredentialGuard_ScenarioEnabled\": " << cgScenario.ToJson() << ",\n";
  os << "    \"GPO_CredentialsDelegation_Present\": " << (gpoCredDelegPresent ? "true" : "false") << ",\n";
  os << "    \"GPO_AllowDefaultCredentials\": " << gpoAllowDef.ToJson() << ",\n";
  os << "    \"GPO_ConcatenateDefaults_AllowDefault\": " << gpoConcatDef.ToJson() << ",\n";
  os << "    \"HKCU_RemoteDesktop_SuppressWhenMinimized\": " << hkcuSuppressMin.ToJson() << ",\n";
  os << "    \"HKLM_RemoteDesktop_SuppressWhenMinimized\": " << hklmSuppressMin.ToJson() << "\n";
  os << "  },\n";
  os << "  \"logon\": {\n";
  os << "    \"ok\": " << (logon.ok ? "true" : "false") << ",\n";
  os << "    \"auth_package\": " << JsonEscapeW(logon.authPackage) << ",\n";
  os << "    \"logon_domain\": " << JsonEscapeW(logon.logonDomain) << ",\n";
  os << "    \"user_name\": " << JsonEscapeW(logon.userName) << ",\n";
  os << "    \"logon_type\": " << logon.logonType << ",\n";
  os << "    \"sam_name\": " << JsonEscapeW(logon.samName) << ",\n";
  os << "    \"upn\": " << JsonEscapeW(logon.upn) << "\n";
  os << "  },\n";
  os << "  \"is_elevated\": " << (elevated ? "true" : "false") << ",\n";
  os << "  \"password_likely_required_reasons\": [";
  for (size_t i = 0; i < reasons.size(); ++i) {
    if (i > 0) os << ", ";
    os << JsonEscape(reasons[i]);
  }
  os << "]\n";
  os << "}\n";
  std::cout << os.str() << std::flush;
  return 0;
}

class RdpAxSite final
    : public IOleClientSite,
      public IOleInPlaceSite,
      public IOleInPlaceFrame,
      public IOleControlSite,
      public IDispatch {
 public:
  struct EventCallbacks {
    void* userData = nullptr;
    void (*onConnecting)(void*) = nullptr;
    void (*onConnected)(void*) = nullptr;
    void (*onLoginComplete)(void*) = nullptr;
    void (*onDisconnected)(void*, long discReason) = nullptr;
    void (*onLogonError)(void*, long errorCode) = nullptr;
    void (*onWarning)(void*, long warningCode) = nullptr;
    void (*onFatalError)(void*, long errorCode) = nullptr;
    void (*onAuthWarning)(void*) = nullptr;
  };

  RdpAxSite(HWND topHwnd, HWND containerHwnd, EventCallbacks cb)
      : topHwnd_(topHwnd), containerHwnd_(containerHwnd), cb_(cb) {}

  void SetInPlaceObject(IOleInPlaceObject* inPlace) { inPlaceObj_ = inPlace; }

  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    *ppv = nullptr;
    if (riid == IID_IUnknown || riid == IID_IOleClientSite) {
      *ppv = static_cast<IOleClientSite*>(this);
    } else if (riid == IID_IOleWindow || riid == IID_IOleInPlaceSite) {
      *ppv = static_cast<IOleInPlaceSite*>(this);
    } else if (riid == IID_IOleInPlaceFrame || riid == IID_IOleInPlaceUIWindow) {
      *ppv = static_cast<IOleInPlaceFrame*>(this);
    } else if (riid == IID_IOleControlSite) {
      *ppv = static_cast<IOleControlSite*>(this);
    } else if (riid == IID_IDispatch || riid == MSTSCLib::DIID_IMsTscAxEvents) {
      *ppv = static_cast<IDispatch*>(this);
    } else {
      return E_NOINTERFACE;
    }
    AddRef();
    return S_OK;
  }

  ULONG STDMETHODCALLTYPE AddRef() override { return ++refCount_; }

  ULONG STDMETHODCALLTYPE Release() override {
    const ULONG c = --refCount_;
    if (c == 0) delete this;
    return c;
  }

  HRESULT STDMETHODCALLTYPE SaveObject() override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE GetMoniker(DWORD, DWORD, IMoniker**) override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE GetContainer(IOleContainer** ppContainer) override {
    if (ppContainer) *ppContainer = nullptr;
    return E_NOINTERFACE;
  }
  HRESULT STDMETHODCALLTYPE ShowObject() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE OnShowWindow(BOOL) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE RequestNewObjectLayout() override { return E_NOTIMPL; }

  HRESULT STDMETHODCALLTYPE GetWindow(HWND* phwnd) override {
    if (!phwnd) return E_POINTER;
    *phwnd = containerHwnd_;
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE ContextSensitiveHelp(BOOL) override { return E_NOTIMPL; }

  HRESULT STDMETHODCALLTYPE CanInPlaceActivate() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE OnInPlaceActivate() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE OnUIActivate() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE GetWindowContext(
      IOleInPlaceFrame** ppFrame,
      IOleInPlaceUIWindow** ppDoc,
      LPRECT lprcPosRect,
      LPRECT lprcClipRect,
      LPOLEINPLACEFRAMEINFO lpFrameInfo) override {
    if (ppFrame) {
      *ppFrame = static_cast<IOleInPlaceFrame*>(this);
      AddRef();
    }
    if (ppDoc) *ppDoc = nullptr;
    RECT rc{};
    GetClientRect(containerHwnd_, &rc);
    if (lprcPosRect) *lprcPosRect = rc;
    if (lprcClipRect) *lprcClipRect = rc;
    if (lpFrameInfo) {
      lpFrameInfo->cb = sizeof(OLEINPLACEFRAMEINFO);
      lpFrameInfo->fMDIApp = FALSE;
      lpFrameInfo->hwndFrame = topHwnd_;
      lpFrameInfo->haccel = nullptr;
      lpFrameInfo->cAccelEntries = 0;
    }
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE Scroll(SIZE) override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE OnUIDeactivate(BOOL) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE OnInPlaceDeactivate() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE DiscardUndoState() override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE DeactivateAndUndo() override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE OnPosRectChange(LPCRECT lprcPosRect) override {
    if (inPlaceObj_ && lprcPosRect) {
      inPlaceObj_->SetObjectRects(lprcPosRect, lprcPosRect);
    }
    return S_OK;
  }

  HRESULT STDMETHODCALLTYPE GetBorder(LPRECT) override { return INPLACE_E_NOTOOLSPACE; }
  HRESULT STDMETHODCALLTYPE RequestBorderSpace(LPCBORDERWIDTHS) override { return INPLACE_E_NOTOOLSPACE; }
  HRESULT STDMETHODCALLTYPE SetBorderSpace(LPCBORDERWIDTHS) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE SetActiveObject(IOleInPlaceActiveObject*, LPCOLESTR) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE InsertMenus(HMENU, LPOLEMENUGROUPWIDTHS) override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE SetMenu(HMENU, HOLEMENU, HWND) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE RemoveMenus(HMENU) override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE SetStatusText(LPCOLESTR) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE EnableModeless(BOOL) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE TranslateAccelerator(LPMSG, WORD) override { return E_NOTIMPL; }

  HRESULT STDMETHODCALLTYPE OnControlInfoChanged() override { return S_OK; }
  HRESULT STDMETHODCALLTYPE LockInPlaceActive(BOOL) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE GetExtendedControl(IDispatch** ppDisp) override {
    if (ppDisp) *ppDisp = nullptr;
    return E_NOTIMPL;
  }
  HRESULT STDMETHODCALLTYPE TransformCoords(POINTL*, POINTF*, DWORD) override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE TranslateAccelerator(MSG*, DWORD) override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE OnFocus(BOOL) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE ShowPropertyFrame() override { return E_NOTIMPL; }

  HRESULT STDMETHODCALLTYPE GetTypeInfoCount(UINT* pctinfo) override {
    if (pctinfo) *pctinfo = 0;
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE GetTypeInfo(UINT, LCID, ITypeInfo**) override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE GetIDsOfNames(REFIID, LPOLESTR*, UINT, LCID, DISPID*) override { return E_NOTIMPL; }
  HRESULT STDMETHODCALLTYPE Invoke(
      DISPID dispIdMember,
      REFIID,
      LCID,
      WORD,
      DISPPARAMS* pDispParams,
      VARIANT*,
      EXCEPINFO*,
      UINT*) override {
    auto argLong = [&](UINT idx) -> long {
      if (!pDispParams || pDispParams->cArgs <= idx) return 0;
      const VARIANT& v = pDispParams->rgvarg[pDispParams->cArgs - 1 - idx];
      if (v.vt == VT_I4) return v.lVal;
      if (v.vt == VT_I2) return v.iVal;
      if (v.vt == VT_UI4) return static_cast<long>(v.ulVal);
      return 0;
    };
    switch (dispIdMember) {
      case 1:
        if (cb_.onConnecting) cb_.onConnecting(cb_.userData);
        break;
      case 2:
        if (cb_.onConnected) cb_.onConnected(cb_.userData);
        break;
      case 3:
        if (cb_.onLoginComplete) cb_.onLoginComplete(cb_.userData);
        break;
      case 4:
        if (cb_.onDisconnected) cb_.onDisconnected(cb_.userData, argLong(0));
        break;
      case 10:
        if (cb_.onFatalError) cb_.onFatalError(cb_.userData, argLong(0));
        break;
      case 12:
        if (cb_.onWarning) cb_.onWarning(cb_.userData, argLong(0));
        break;
      case 15:
        if (cb_.onAuthWarning) cb_.onAuthWarning(cb_.userData);
        break;
      case 20:
        if (cb_.onLogonError) cb_.onLogonError(cb_.userData, argLong(0));
        break;
      default:
        break;
    }
    return S_OK;
  }

 private:
  ~RdpAxSite() = default;

  std::atomic<ULONG> refCount_{1};
  HWND topHwnd_ = nullptr;
  HWND containerHwnd_ = nullptr;
  IOleInPlaceObject* inPlaceObj_ = nullptr;
  EventCallbacks cb_{};
};

struct RdpHostInstance {
  HWND topHwnd = nullptr;
  HWND containerHwnd = nullptr;
  RdpAxSite* site = nullptr;
  MSTSCLib::IMsRdpClient9* rdp = nullptr;
  IOleObject* oleObj = nullptr;
  IPersistStreamInit* persistInit = nullptr;
  IOleInPlaceObject* inPlaceObj = nullptr;
  IConnectionPointContainer* cpc = nullptr;
  IConnectionPoint* cp = nullptr;
  MSTSCLib::IMsRdpExtendedSettings* extSettings = nullptr;
  MSTSCLib::IMsRdpClientNonScriptable5* nonScriptable = nullptr;
  DWORD cookie = 0;

  void ResizeToContainer() {
    if (!inPlaceObj || !containerHwnd) return;
    RECT rc{};
    GetClientRect(containerHwnd, &rc);
    inPlaceObj->SetObjectRects(&rc, &rc);
  }

  void Teardown() {
    if (cp && cookie != 0) {
      cp->Unadvise(cookie);
      cookie = 0;
    }
    if (inPlaceObj) {
      inPlaceObj->InPlaceDeactivate();
      inPlaceObj->Release();
      inPlaceObj = nullptr;
    }
    if (site) site->SetInPlaceObject(nullptr);
    if (oleObj) {
      oleObj->Close(OLECLOSE_NOSAVE);
      oleObj->SetClientSite(nullptr);
      oleObj->Release();
      oleObj = nullptr;
    }
    if (persistInit) {
      persistInit->Release();
      persistInit = nullptr;
    }
    if (cp) {
      cp->Release();
      cp = nullptr;
    }
    if (cpc) {
      cpc->Release();
      cpc = nullptr;
    }
    if (extSettings) {
      extSettings->Release();
      extSettings = nullptr;
    }
    if (nonScriptable) {
      nonScriptable->Release();
      nonScriptable = nullptr;
    }
    if (rdp) {
      rdp->Release();
      rdp = nullptr;
    }
    if (site) {
      site->Release();
      site = nullptr;
    }
  }
};

struct RdpInitTrace {
  HRESULT oleInit = E_FAIL;
  bool hwndCreated = false;
  HRESULT coCreate = E_FAIL;
  HRESULT qiOleObject = E_FAIL;
  HRESULT setClientSite = E_FAIL;
  HRESULT initNew = E_FAIL;
  HRESULT qiInPlaceObject = E_FAIL;
  HRESULT doVerbInPlace = E_FAIL;
  HRESULT qiCpc = E_FAIL;
  HRESULT findCp = E_FAIL;
  HRESULT advise = E_FAIL;
  HRESULT putServer = E_FAIL;
  HRESULT qiExtSettings = E_FAIL;
  HRESULT putConnectToChild = E_FAIL;
  HRESULT getAdvSettings = E_FAIL;
  HRESULT putAllowBgInput = E_FAIL;
  HRESULT putRedirectClipboard = E_FAIL;
  HRESULT putEnableCredSsp = E_FAIL;
  HRESULT putDesktopWidth = E_FAIL;
  HRESULT putDesktopHeight = E_FAIL;
  HRESULT putSmartSizing = E_FAIL;
  HRESULT qiNonScriptable = E_FAIL;
};

bool InitRdpControlInContainer(
    HWND topHwnd,
    HWND containerHwnd,
    int desktopWidth,
    int desktopHeight,
    RdpAxSite::EventCallbacks callbacks,
    RdpHostInstance& out,
    RdpInitTrace& tr) {
  out.topHwnd = topHwnd;
  out.containerHwnd = containerHwnd;

  tr.coCreate = CoCreateInstance(
      MSTSCLib::CLSID_MsRdpClient9NotSafeForScripting, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&out.rdp));
  if (FAILED(tr.coCreate) || !out.rdp) return false;

  tr.qiOleObject = out.rdp->QueryInterface(IID_PPV_ARGS(&out.oleObj));
  if (FAILED(tr.qiOleObject) || !out.oleObj) return false;

  out.site = new RdpAxSite(topHwnd, containerHwnd, callbacks);
  tr.setClientSite = out.oleObj->SetClientSite(static_cast<IOleClientSite*>(out.site));
  if (FAILED(tr.setClientSite)) return false;

  if (SUCCEEDED(out.rdp->QueryInterface(IID_PPV_ARGS(&out.persistInit))) && out.persistInit) {
    tr.initNew = out.persistInit->InitNew();
  } else {
    tr.initNew = S_FALSE;
  }

  tr.qiInPlaceObject = out.rdp->QueryInterface(IID_PPV_ARGS(&out.inPlaceObj));
  if (SUCCEEDED(tr.qiInPlaceObject) && out.inPlaceObj) {
    out.site->SetInPlaceObject(out.inPlaceObj);
  }

  RECT rc{};
  GetClientRect(containerHwnd, &rc);
  tr.doVerbInPlace = out.oleObj->DoVerb(
      OLEIVERB_INPLACEACTIVATE, nullptr, static_cast<IOleClientSite*>(out.site), 0, containerHwnd, &rc);
  if (FAILED(tr.doVerbInPlace)) return false;

  out.ResizeToContainer();

  tr.qiCpc = out.rdp->QueryInterface(IID_PPV_ARGS(&out.cpc));
  if (FAILED(tr.qiCpc) || !out.cpc) return false;

  tr.findCp = out.cpc->FindConnectionPoint(MSTSCLib::DIID_IMsTscAxEvents, &out.cp);
  if (FAILED(tr.findCp) || !out.cp) return false;

  tr.advise = out.cp->Advise(static_cast<IDispatch*>(out.site), &out.cookie);
  if (FAILED(tr.advise)) return false;

  BSTR serverBstr = SysAllocString(L"localhost");
  tr.putServer = out.rdp->put_Server(serverBstr);
  SysFreeString(serverBstr);
  if (FAILED(tr.putServer)) return false;

  tr.qiExtSettings = out.rdp->QueryInterface(IID_PPV_ARGS(&out.extSettings));
  if (FAILED(tr.qiExtSettings) || !out.extSettings) return false;

  BSTR propChild = SysAllocString(L"ConnectToChildSession");
  VARIANT vTrue;
  VariantInit(&vTrue);
  vTrue.vt = VT_BOOL;
  vTrue.boolVal = VARIANT_TRUE;
  tr.putConnectToChild = out.extSettings->put_Property(propChild, &vTrue);
  SysFreeString(propChild);
  VariantClear(&vTrue);
  if (FAILED(tr.putConnectToChild)) return false;

  MSTSCLib::IMsRdpClientAdvancedSettings8* adv9 = nullptr;
  tr.getAdvSettings = out.rdp->get_AdvancedSettings9(&adv9);
  if (FAILED(tr.getAdvSettings) || !adv9) return false;

  tr.putAllowBgInput = adv9->put_allowBackgroundInput(1);
  tr.putRedirectClipboard = adv9->put_RedirectClipboard(VARIANT_FALSE);
  tr.putEnableCredSsp = adv9->put_EnableCredSspSupport(VARIANT_TRUE);
  tr.putSmartSizing = adv9->put_SmartSizing(VARIANT_TRUE);
  adv9->put_DisplayConnectionBar(VARIANT_FALSE);
  adv9->Release();

  tr.putDesktopWidth = out.rdp->put_DesktopWidth(desktopWidth);
  tr.putDesktopHeight = out.rdp->put_DesktopHeight(desktopHeight);
  tr.qiNonScriptable = out.rdp->QueryInterface(IID_PPV_ARGS(&out.nonScriptable));

  return SUCCEEDED(tr.putAllowBgInput) && SUCCEEDED(tr.putRedirectClipboard) && SUCCEEDED(tr.putEnableCredSsp) &&
      SUCCEEDED(tr.putDesktopWidth) && SUCCEEDED(tr.putDesktopHeight) && SUCCEEDED(tr.putSmartSizing) &&
      SUCCEEDED(tr.qiNonScriptable);
}

int RunRdpInitSmoke() {
  RdpInitTrace tr;
  tr.oleInit = OleInitialize(nullptr);
  const bool didOleInit = SUCCEEDED(tr.oleInit);

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"WisleRdpSmokeClass";
  RegisterClassExW(&wc);

  HWND topHwnd = CreateWindowExW(
      0, wc.lpszClassName, L"WisleRdpSmoke", WS_OVERLAPPEDWINDOW,
      -32000, -32000, 1280, 800, nullptr, nullptr, wc.hInstance, nullptr);
  HWND containerHwnd = topHwnd
      ? CreateWindowExW(0, L"STATIC", L"", WS_CHILD | WS_CLIPCHILDREN, 0, 0, 1280, 800, topHwnd, nullptr, wc.hInstance, nullptr)
      : nullptr;
  tr.hwndCreated = (topHwnd != nullptr && containerHwnd != nullptr);

  RdpHostInstance host;
  bool initOk = false;
  if (tr.hwndCreated) {
    initOk = InitRdpControlInContainer(topHwnd, containerHwnd, 1280, 800, {}, host, tr);
  }
  host.Teardown();
  if (topHwnd) DestroyWindow(topHwnd);
  UnregisterClassW(wc.lpszClassName, wc.hInstance);
  if (didOleInit) OleUninitialize();

  std::ostringstream os;
  os << "{\n";
  os << "  \"ok\": " << (initOk ? "true" : "false") << ",\n";
  os << "  \"ole_init\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.oleInit))) << ",\n";
  os << "  \"hwnd_created\": " << (tr.hwndCreated ? "true" : "false") << ",\n";
  os << "  \"co_create_msrdp9\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.coCreate))) << ",\n";
  os << "  \"set_client_site\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.setClientSite))) << ",\n";
  os << "  \"init_new\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.initNew))) << ",\n";
  os << "  \"do_verb_inplace_activate\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.doVerbInPlace))) << ",\n";
  os << "  \"advise_imstscax_events\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.advise))) << ",\n";
  os << "  \"put_server\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.putServer))) << ",\n";
  os << "  \"put_connect_to_child_session\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.putConnectToChild))) << ",\n";
  os << "  \"put_allow_background_input\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.putAllowBgInput))) << ",\n";
  os << "  \"put_redirect_clipboard_false\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.putRedirectClipboard))) << ",\n";
  os << "  \"put_enable_credssp\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.putEnableCredSsp))) << ",\n";
  os << "  \"put_desktop_width\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.putDesktopWidth))) << ",\n";
  os << "  \"put_desktop_height\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.putDesktopHeight))) << ",\n";
  os << "  \"put_smart_sizing\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.putSmartSizing))) << ",\n";
  os << "  \"qi_non_scriptable5\": " << JsonEscape(FormatHex32(static_cast<uint32_t>(tr.qiNonScriptable))) << "\n";
  os << "}\n";
  std::cout << os.str() << std::flush;
  return initOk ? 0 : 1;
}

bool RunElevatedSelfAndWait(const std::wstring& params, DWORD& exitCodeOut, DWORD& win32ErrOut) {
  win32ErrOut = 0;
  const std::wstring self = GetSelfExePath();
  SHELLEXECUTEINFOW sei{};
  sei.cbSize = sizeof(sei);
  sei.fMask = SEE_MASK_NOCLOSEPROCESS;
  sei.lpVerb = L"runas";
  sei.lpFile = self.c_str();
  sei.lpParameters = params.c_str();
  sei.nShow = SW_HIDE;
  if (!ShellExecuteExW(&sei)) {
    win32ErrOut = GetLastError();
    return false;
  }
  if (sei.hProcess) {
    WaitForSingleObject(sei.hProcess, INFINITE);
    GetExitCodeProcess(sei.hProcess, &exitCodeOut);
    CloseHandle(sei.hProcess);
  }
  return true;
}

struct StateBackup {
  bool exists = false;
  bool systemBaselineRecorded = false;
  bool wtsChildWasEnabled = false;
  bool fDenyTsExisted = false;
  DWORD fDenyTsOld = 1;
  bool fDenyTsModified = false;
  DWORD termSvcOldStartType = SERVICE_DEMAND_START;
  bool termSvcWasRunning = false;
  bool termSvcStartModified = false;
  bool hkcuSuppressExisted = false;
  DWORD hkcuSuppressOld = 0;
  bool hkcuSuppressModified = false;
};

std::string ReadFileUtf8(const std::wstring& path) {
  std::ifstream ifs(path, std::ios::binary);
  if (!ifs.is_open()) return {};
  std::ostringstream ss;
  ss << ifs.rdbuf();
  return ss.str();
}

bool WriteFileUtf8(const std::wstring& path, const std::string& content) {
  std::ofstream ofs(path, std::ios::binary | std::ios::trunc);
  if (!ofs.is_open()) return false;
  ofs.write(content.data(), static_cast<std::streamsize>(content.size()));
  return ofs.good();
}

bool ParseBoolField(const std::string& json, const std::string& key, bool fallback) {
  const std::string needle = "\"" + key + "\"";
  size_t pos = json.find(needle);
  if (pos == std::string::npos) return fallback;
  pos = json.find(':', pos + needle.size());
  if (pos == std::string::npos) return fallback;
  const size_t tPos = json.find("true", pos);
  const size_t fPos = json.find("false", pos);
  const size_t cPos = json.find_first_of(",}", pos);
  if (tPos != std::string::npos && (cPos == std::string::npos || tPos < cPos)) return true;
  if (fPos != std::string::npos && (cPos == std::string::npos || fPos < cPos)) return false;
  return fallback;
}

DWORD ParseDwordField(const std::string& json, const std::string& key, DWORD fallback) {
  const std::string needle = "\"" + key + "\"";
  size_t pos = json.find(needle);
  if (pos == std::string::npos) return fallback;
  pos = json.find(':', pos + needle.size());
  if (pos == std::string::npos) return fallback;
  ++pos;
  while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t')) ++pos;
  if (pos >= json.size()) return fallback;
  char* endPtr = nullptr;
  unsigned long val = std::strtoul(json.c_str() + pos, &endPtr, 10);
  if (endPtr == json.c_str() + pos) return fallback;
  return static_cast<DWORD>(val);
}

StateBackup LoadBackup(const std::wstring& stateFile) {
  StateBackup b;
  const std::string json = ReadFileUtf8(stateFile);
  if (json.empty()) return b;
  b.exists = true;
  b.systemBaselineRecorded = ParseBoolField(json, "system_baseline_recorded", false);
  b.wtsChildWasEnabled = ParseBoolField(json, "wts_child_was_enabled", false);
  b.fDenyTsExisted = ParseBoolField(json, "fdeny_ts_existed", true);
  b.fDenyTsOld = ParseDwordField(json, "fdeny_ts_old", 1);
  b.fDenyTsModified = ParseBoolField(json, "fdeny_ts_modified", false);
  b.termSvcOldStartType = ParseDwordField(json, "term_svc_old_start_type", SERVICE_DEMAND_START);
  b.termSvcWasRunning = ParseBoolField(json, "term_svc_was_running", false);
  b.termSvcStartModified = ParseBoolField(json, "term_svc_start_modified", false);
  b.hkcuSuppressExisted = ParseBoolField(json, "hkcu_suppress_existed", false);
  b.hkcuSuppressOld = ParseDwordField(json, "hkcu_suppress_old", 0);
  b.hkcuSuppressModified = ParseBoolField(json, "hkcu_suppress_modified", false);
  return b;
}

bool SaveBackup(const std::wstring& stateFile, const StateBackup& b) {
  std::ostringstream os;
  os << "{\n";
  os << "  \"system_baseline_recorded\": " << (b.systemBaselineRecorded ? "true" : "false") << ",\n";
  os << "  \"wts_child_was_enabled\": " << (b.wtsChildWasEnabled ? "true" : "false") << ",\n";
  os << "  \"fdeny_ts_existed\": " << (b.fDenyTsExisted ? "true" : "false") << ",\n";
  os << "  \"fdeny_ts_old\": " << b.fDenyTsOld << ",\n";
  os << "  \"fdeny_ts_modified\": " << (b.fDenyTsModified ? "true" : "false") << ",\n";
  os << "  \"term_svc_old_start_type\": " << b.termSvcOldStartType << ",\n";
  os << "  \"term_svc_was_running\": " << (b.termSvcWasRunning ? "true" : "false") << ",\n";
  os << "  \"term_svc_start_modified\": " << (b.termSvcStartModified ? "true" : "false") << ",\n";
  os << "  \"hkcu_suppress_existed\": " << (b.hkcuSuppressExisted ? "true" : "false") << ",\n";
  os << "  \"hkcu_suppress_old\": " << b.hkcuSuppressOld << ",\n";
  os << "  \"hkcu_suppress_modified\": " << (b.hkcuSuppressModified ? "true" : "false") << "\n";
  os << "}\n";
  return WriteFileUtf8(stateFile, os.str());
}

void RestoreHkcuSuppressFromBackup(StateBackup& b) {
  if (!b.hkcuSuppressModified) return;
  if (b.hkcuSuppressExisted) {
    WriteRegDword(HKEY_CURRENT_USER, L"Software\\Microsoft\\Terminal Server Client", L"RemoteDesktop_SuppressWhenMinimized", b.hkcuSuppressOld);
  } else {
    DeleteRegValue(HKEY_CURRENT_USER, L"Software\\Microsoft\\Terminal Server Client", L"RemoteDesktop_SuppressWhenMinimized");
  }
  b.hkcuSuppressModified = false;
}

int RunElevatedEnable(const std::wstring& stateFile, bool allowTsConnections) {
  StateBackup b = LoadBackup(stateFile);
  if (!b.exists || !b.systemBaselineRecorded) {
    BOOL curEnabled = FALSE;
    WTSIsChildSessionsEnabled(&curEnabled);
    b.wtsChildWasEnabled = (curEnabled != FALSE);
    const auto fDeny = ReadRegDword(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Terminal Server", L"fDenyTSConnections");
    b.fDenyTsExisted = fDeny.exists;
    b.fDenyTsOld = fDeny.exists ? fDeny.value : 1;
    const auto termSvc = QueryTermServiceStatus();
    b.termSvcOldStartType = (termSvc.startType == 0xFFFFFFFF) ? SERVICE_DEMAND_START : termSvc.startType;
    b.termSvcWasRunning = (termSvc.state == SERVICE_RUNNING);
    b.systemBaselineRecorded = true;
  }

  if (!WTSEnableChildSessions(TRUE)) {
    const DWORD err = GetLastError();
    EmitJsonLine("{\"ok\":false,\"action\":\"enable\",\"error\":\"WTSEnableChildSessions(TRUE) failed\",\"win32_error\":" + std::to_string(err) + "}");
    return 1;
  }

  if (allowTsConnections) {
    if (WriteRegDword(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Terminal Server", L"fDenyTSConnections", 0) == ERROR_SUCCESS) {
      b.fDenyTsModified = true;
    }
  }

  SC_HANDLE scm = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
  if (scm) {
    SC_HANDLE svc = OpenServiceW(scm, L"TermService", SERVICE_QUERY_STATUS | SERVICE_QUERY_CONFIG | SERVICE_CHANGE_CONFIG | SERVICE_START);
    if (svc) {
      SERVICE_STATUS_PROCESS ssp{};
      DWORD needed = 0;
      if (QueryServiceStatusEx(svc, SC_STATUS_PROCESS_INFO, reinterpret_cast<LPBYTE>(&ssp), sizeof(ssp), &needed)) {
        if (b.termSvcOldStartType == SERVICE_DISABLED) {
          if (ChangeServiceConfigW(svc, SERVICE_NO_CHANGE, SERVICE_DEMAND_START, SERVICE_NO_CHANGE, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr)) {
            b.termSvcStartModified = true;
          }
        }
        if (ssp.dwCurrentState != SERVICE_RUNNING) {
          if (StartServiceW(svc, 0, nullptr)) {
            for (int i = 0; i < 40; ++i) {
              Sleep(250);
              if (QueryServiceStatusEx(svc, SC_STATUS_PROCESS_INFO, reinterpret_cast<LPBYTE>(&ssp), sizeof(ssp), &needed) &&
                  ssp.dwCurrentState == SERVICE_RUNNING) {
                break;
              }
            }
          }
        }
      }
      CloseServiceHandle(svc);
    }
    CloseServiceHandle(scm);
  }

  b.exists = true;
  SaveBackup(stateFile, b);
  return 0;
}

int RunElevatedRestore(const std::wstring& stateFile, bool restoreHkcuToo) {
  StateBackup b = LoadBackup(stateFile);

  DWORD childSid = 0xFFFFFFFF;
  if (WTSGetChildSessionId(&childSid) && childSid != 0xFFFFFFFF) {
    WTSLogoffSession(WTS_CURRENT_SERVER_HANDLE, childSid, TRUE);
  }
  if (!b.exists || !b.wtsChildWasEnabled) {
    WTSEnableChildSessions(FALSE);
  }

  if (b.exists && b.fDenyTsModified) {
    if (b.fDenyTsExisted) {
      WriteRegDword(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Terminal Server", L"fDenyTSConnections", b.fDenyTsOld);
    } else {
      DeleteRegValue(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Terminal Server", L"fDenyTSConnections");
    }
  }

  if (b.exists) {
    SC_HANDLE scm = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
    if (scm) {
      SC_HANDLE svc = OpenServiceW(scm, L"TermService", SERVICE_QUERY_STATUS | SERVICE_CHANGE_CONFIG | SERVICE_STOP);
      if (svc) {
        if (!b.termSvcWasRunning) {
          SERVICE_STATUS ss{};
          ControlService(svc, SERVICE_CONTROL_STOP, &ss);
        }
        if (b.termSvcStartModified) {
          ChangeServiceConfigW(svc, SERVICE_NO_CHANGE, b.termSvcOldStartType, SERVICE_NO_CHANGE, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr);
        }
        CloseServiceHandle(svc);
      }
      CloseServiceHandle(scm);
    }
    if (restoreHkcuToo) {
      RestoreHkcuSuppressFromBackup(b);
      DeleteFileW(stateFile.c_str());
    }
  }
  return 0;
}

int RunEnable(const std::wstring& stateFile, bool allowTsConnections, bool suppressMinimized) {
  if (stateFile.empty()) {
    EmitJsonLine("{\"ok\":false,\"action\":\"enable\",\"error\":\"--state-file <path> is required\"}");
    return 2;
  }

  if (suppressMinimized) {
    StateBackup b = LoadBackup(stateFile);
    if (!b.exists || !b.hkcuSuppressModified) {
      const auto cur = ReadRegDword(HKEY_CURRENT_USER, L"Software\\Microsoft\\Terminal Server Client", L"RemoteDesktop_SuppressWhenMinimized");
      b.hkcuSuppressExisted = cur.exists;
      b.hkcuSuppressOld = cur.exists ? cur.value : 0;
    }
    if (WriteRegDword(HKEY_CURRENT_USER, L"Software\\Microsoft\\Terminal Server Client", L"RemoteDesktop_SuppressWhenMinimized", 2) == ERROR_SUCCESS) {
      b.hkcuSuppressModified = true;
      b.exists = true;
      SaveBackup(stateFile, b);
    }
  }

  DWORD rc = 1;
  if (IsCurrentProcessElevated()) {
    rc = static_cast<DWORD>(RunElevatedEnable(stateFile, allowTsConnections));
  } else {
    std::wstring params = L"--elevated-enable --state-file " + QuoteArg(stateFile);
    if (allowTsConnections) params += L" --allow-ts-connections";
    DWORD win32Err = 0;
    if (!RunElevatedSelfAndWait(params, rc, win32Err)) {
      EmitJsonLine("{\"ok\":false,\"action\":\"enable\",\"cancelled\":" +
                   std::string(win32Err == ERROR_CANCELLED ? "true" : "false") +
                   ",\"error\":\"Elevation declined or failed\",\"win32_error\":" + std::to_string(win32Err) + "}");
      return 1;
    }
  }

  if (rc != 0) {
    EmitJsonLine("{\"ok\":false,\"action\":\"enable\",\"error\":\"Elevated enable failed\",\"exit_code\":" + std::to_string(rc) + "}");
    return 1;
  }

  EmitJsonLine("{\"ok\":true,\"action\":\"enable\",\"allow_ts_connections\":" +
               std::string(allowTsConnections ? "true" : "false") +
               ",\"suppress_minimized\":" + std::string(suppressMinimized ? "true" : "false") + "}");
  return 0;
}

int RunRestore(const std::wstring& stateFile) {
  if (stateFile.empty()) {
    EmitJsonLine("{\"ok\":false,\"action\":\"restore\",\"error\":\"--state-file <path> is required\"}");
    return 2;
  }

  DWORD rc = 1;
  if (IsCurrentProcessElevated()) {
    rc = static_cast<DWORD>(RunElevatedRestore(stateFile, true));
  } else {
    const std::wstring params = L"--elevated-restore --state-file " + QuoteArg(stateFile);
    DWORD win32Err = 0;
    if (!RunElevatedSelfAndWait(params, rc, win32Err)) {
      EmitJsonLine("{\"ok\":false,\"action\":\"restore\",\"cancelled\":" +
                   std::string(win32Err == ERROR_CANCELLED ? "true" : "false") +
                   ",\"error\":\"Elevation declined or failed\",\"win32_error\":" + std::to_string(win32Err) + "}");
      return 1;
    }
    StateBackup b = LoadBackup(stateFile);
    if (b.exists) {
      RestoreHkcuSuppressFromBackup(b);
      DeleteFileW(stateFile.c_str());
    }
  }

  if (rc != 0) {
    EmitJsonLine("{\"ok\":false,\"action\":\"restore\",\"error\":\"Elevated restore failed\",\"exit_code\":" + std::to_string(rc) + "}");
    return 1;
  }

  EmitJsonLine("{\"ok\":true,\"action\":\"restore\"}");
  return 0;
}

// --- Sidecar serve mode ---

struct PowerGuard {
  HANDLE handle = nullptr;
  bool active = false;

  void EnsureCreated() {
    if (handle) return;
    REASON_CONTEXT ctx{};
    ctx.Version = POWER_REQUEST_CONTEXT_VERSION;
    ctx.Flags = POWER_REQUEST_CONTEXT_SIMPLE_STRING;
    ctx.Reason.SimpleReasonString = const_cast<LPWSTR>(L"Wisle background desktop session active");
    handle = PowerCreateRequest(&ctx);
  }

  void SetActive(bool on) {
    if (on == active) return;
    if (on) {
      EnsureCreated();
      if (handle) {
        PowerSetRequest(handle, PowerRequestSystemRequired);
        PowerSetRequest(handle, PowerRequestDisplayRequired);
        active = true;
      }
    } else {
      if (handle && active) {
        PowerClearRequest(handle, PowerRequestDisplayRequired);
        PowerClearRequest(handle, PowerRequestSystemRequired);
      }
      active = false;
    }
  }

  ~PowerGuard() {
    SetActive(false);
    if (handle) {
      CloseHandle(handle);
      handle = nullptr;
    }
  }
};

struct ServeAppState {
  HWND topHwnd = nullptr;
  HWND containerHwnd = nullptr;
  RdpHostInstance host;
  PowerGuard powerGuard;
  VisibilityMode currentMode = kVisPip;
  std::atomic<bool> connected{false};
  std::atomic<bool> loginComplete{false};
  std::atomic<bool> shuttingDown{false};
  DWORD ownedChildSessionId = 0xFFFFFFFF;
};

const char* VisibilityModeName(VisibilityMode mode) {
  switch (mode) {
    case kVisPip: return "pip";
    case kVisNormal: return "normal";
    case kVisMinimized: return "minimized";
    case kVisHidden: return "hidden";
  }
  return "pip";
}

void ApplyServeVisibility(ServeAppState* app, VisibilityMode mode, bool emitEvent) {
  if (!app || !app->topHwnd) return;
  app->currentMode = mode;
  switch (mode) {
    case kVisPip: {
      const int sx = GetSystemMetrics(SM_CXSCREEN);
      const int sy = GetSystemMetrics(SM_CYSCREEN);
      SetWindowPos(app->topHwnd, HWND_TOPMOST, sx - 520, sy - 370, 500, 330, SWP_NOACTIVATE);
      ShowWindow(app->topHwnd, SW_SHOWNOACTIVATE);
      break;
    }
    case kVisNormal: {
      SetWindowPos(app->topHwnd, HWND_NOTOPMOST, 80, 60, 1296, 840, SWP_NOACTIVATE);
      ShowWindow(app->topHwnd, SW_SHOWNORMAL);
      break;
    }
    case kVisMinimized: {
      ShowWindow(app->topHwnd, SW_MINIMIZE);
      break;
    }
    case kVisHidden: {
      ShowWindow(app->topHwnd, SW_HIDE);
      break;
    }
  }
  if (emitEvent) {
    EmitJsonLine(std::string("{\"event\":\"visibility_changed\",\"mode\":") + JsonEscape(VisibilityModeName(mode)) + "}");
  }
}

void LayoutServeContainer(ServeAppState* app) {
  if (!app || !app->topHwnd || !app->containerHwnd) return;
  RECT rc{};
  GetClientRect(app->topHwnd, &rc);
  const int w = (rc.right - rc.left) > 0 ? (rc.right - rc.left) : 500;
  const int h = (rc.bottom - rc.top) > 0 ? (rc.bottom - rc.top) : 330;
  MoveWindow(app->containerHwnd, 0, 0, w, h, TRUE);
  app->host.ResizeToContainer();
}

void LogoffOwnedChildIfAny(ServeAppState* app) {
  DWORD childSid = app->ownedChildSessionId;
  if (childSid == 0xFFFFFFFF) {
    WTSGetChildSessionId(&childSid);
  }
  if (childSid != 0xFFFFFFFF) {
    WTSLogoffSession(WTS_CURRENT_SERVER_HANDLE, childSid, FALSE);
  }
}

LRESULT CALLBACK ServeWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  auto* app = reinterpret_cast<ServeAppState*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
  switch (msg) {
    case WM_SIZE:
      LayoutServeContainer(app);
      return 0;
    case WM_WTSSESSION_CHANGE:
      if (wParam == WTS_SESSION_LOCK) {
        EmitJsonLine("{\"event\":\"host_lock_changed\",\"locked\":true}");
      } else if (wParam == WTS_SESSION_UNLOCK) {
        EmitJsonLine("{\"event\":\"host_lock_changed\",\"locked\":false}");
      }
      return 0;
    case WM_APP_VISIBILITY:
      ApplyServeVisibility(app, static_cast<VisibilityMode>(wParam), true);
      return 0;
    case WM_APP_FOCUS:
      if (app) {
        if (app->currentMode == kVisHidden || app->currentMode == kVisMinimized) {
          ApplyServeVisibility(app, kVisNormal, true);
        }
        SetForegroundWindow(hwnd);
      }
      return 0;
    case WM_APP_DISCONNECT:
      if (app && app->host.rdp && app->connected) {
        app->host.rdp->Disconnect();
      }
      return 0;
    case WM_APP_QUIT:
    case WM_APP_PARENT_DIED:
      if (app) {
        app->shuttingDown = true;
        app->powerGuard.SetActive(false);
        if (app->host.rdp && app->connected) {
          app->host.rdp->Disconnect();
        }
        LogoffOwnedChildIfAny(app);
      }
      DestroyWindow(hwnd);
      return 0;
    case WM_CLOSE:
      if (app) {
        app->shuttingDown = true;
        app->powerGuard.SetActive(false);
        if (app->host.rdp && app->connected) {
          app->host.rdp->Disconnect();
        }
        if (app->currentMode == kVisPip || app->currentMode == kVisNormal) {
          // User clicking the X on the preview window hides it to background rather than killing the session.
          ApplyServeVisibility(app, kVisHidden, true);
          app->shuttingDown = false;
          return 0;
        }
      }
      DestroyWindow(hwnd);
      return 0;
    case WM_DESTROY:
      WTSUnRegisterSessionNotification(hwnd);
      PostQuitMessage(0);
      return 0;
    default:
      break;
  }
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

void OnServeConnectingCb(void*) {
  EmitJsonLine("{\"event\":\"connecting\"}");
}

void OnServeConnectedCb(void* ud) {
  auto* app = static_cast<ServeAppState*>(ud);
  app->connected = true;
  app->powerGuard.SetActive(true);
  EmitJsonLine("{\"event\":\"connected\"}");
}

void OnServeLoginCompleteCb(void* ud) {
  auto* app = static_cast<ServeAppState*>(ud);
  app->loginComplete = true;
  DWORD childSid = 0xFFFFFFFF;
  WTSGetChildSessionId(&childSid);
  app->ownedChildSessionId = childSid;
  EmitJsonLine(std::string("{\"event\":\"login_complete\",\"child_session_id\":") +
               (childSid != 0xFFFFFFFF ? std::to_string(childSid) : "null") + "}");
}

void OnServeDisconnectedCb(void* ud, long discReason) {
  auto* app = static_cast<ServeAppState*>(ud);
  app->connected = false;
  app->loginComplete = false;
  app->powerGuard.SetActive(false);
  long extReason = 0;
  std::wstring errDesc;
  if (app->host.rdp) {
    MSTSCLib::ExtendedDisconnectReasonCode ext{};
    if (SUCCEEDED(app->host.rdp->get_ExtendedDisconnectReason(&ext))) {
      extReason = static_cast<long>(ext);
    }
    BSTR bstrDesc = nullptr;
    if (SUCCEEDED(app->host.rdp->GetErrorDescription(
            static_cast<UINT>(discReason), static_cast<UINT>(extReason), &bstrDesc)) &&
        bstrDesc) {
      errDesc = bstrDesc;
      SysFreeString(bstrDesc);
    }
  }
  std::ostringstream os;
  os << "{\"event\":\"disconnected\",\"disc_reason\":" << discReason
     << ",\"extended_reason\":" << extReason
     << ",\"description\":" << JsonEscapeW(errDesc) << "}";
  EmitJsonLine(os.str());
  if (!app->shuttingDown && app->topHwnd) {
    DestroyWindow(app->topHwnd);
  }
}

void OnServeLogonErrorCb(void*, long errorCode) {
  std::ostringstream os;
  os << "{\"event\":\"logon_error\",\"error_code\":" << errorCode
     << ",\"hex\":" << JsonEscape(FormatHex32(static_cast<uint32_t>(errorCode))) << "}";
  EmitJsonLine(os.str());
}

void OnServeWarningCb(void*, long warningCode) {
  EmitJsonLine("{\"event\":\"warning\",\"code\":" + std::to_string(warningCode) + "}");
}

void OnServeFatalErrorCb(void*, long errorCode) {
  EmitJsonLine("{\"event\":\"fatal_error\",\"code\":" + std::to_string(errorCode) + "}");
}

void OnServeAuthWarningCb(void*) {
  EmitJsonLine("{\"event\":\"auth_warning\"}");
}

bool ApplyCredentialsFromCredUi(HWND parentHwnd, RdpHostInstance& host, bool& cancelledOut) {
  cancelledOut = false;
  CREDUI_INFOW info{};
  info.cbSize = sizeof(info);
  info.hwndParent = parentHwnd;
  info.pszCaptionText = L"Wisle 后台桌面凭据验证";
  info.pszMessageText = L"请输入当前 Windows 账户密码以创建独立后台桌面（PIN 通常无法用于本地子会话，密码仅在本地内存验证）";

  DWORD authPkg = 0;
  LPVOID outCred = nullptr;
  ULONG outCredSize = 0;
  BOOL save = FALSE;
  const DWORD promptRc = CredUIPromptForWindowsCredentialsW(
      &info, 0, &authPkg, nullptr, 0, &outCred, &outCredSize, &save, CREDUIWIN_GENERIC);
  if (promptRc != ERROR_SUCCESS) {
    cancelledOut = (promptRc == ERROR_CANCELLED);
    if (!cancelledOut) {
      EmitJsonLine("{\"event\":\"error\",\"code\":\"CREDUI_FAILED\",\"win32_error\":" + std::to_string(promptRc) + "}");
    }
    return false;
  }

  std::vector<wchar_t> userBuf(512, L'\0');
  std::vector<wchar_t> domainBuf(256, L'\0');
  std::vector<wchar_t> passBuf(512, L'\0');
  DWORD userLen = static_cast<DWORD>(userBuf.size());
  DWORD domainLen = static_cast<DWORD>(domainBuf.size());
  DWORD passLen = static_cast<DWORD>(passBuf.size());

  const BOOL unpackOk = CredUnPackAuthenticationBufferW(
      0, outCred, outCredSize, userBuf.data(), &userLen, domainBuf.data(), &domainLen, passBuf.data(), &passLen);
  SecureZeroMemory(outCred, outCredSize);
  CoTaskMemFree(outCred);

  if (!unpackOk) {
    const DWORD err = GetLastError();
    SecureZeroMemory(passBuf.data(), passBuf.size() * sizeof(wchar_t));
    EmitJsonLine("{\"event\":\"error\",\"code\":\"CRED_UNPACK_FAILED\",\"win32_error\":" + std::to_string(err) + "}");
    return false;
  }

  std::wstring user(userBuf.data());
  std::wstring domain(domainBuf.data());
  if (domain.empty()) {
    const size_t slash = user.find(L'\\');
    if (slash != std::wstring::npos) {
      domain = user.substr(0, slash);
      user = user.substr(slash + 1);
    }
  }

  if (!domain.empty()) {
    BSTR d = SysAllocString(domain.c_str());
    host.rdp->put_Domain(d);
    SysFreeString(d);
  }
  if (!user.empty()) {
    BSTR u = SysAllocString(user.c_str());
    host.rdp->put_UserName(u);
    SysFreeString(u);
  }

  if (!host.nonScriptable) {
    SecureZeroMemory(passBuf.data(), passBuf.size() * sizeof(wchar_t));
    return false;
  }

  host.nonScriptable->put_PromptForCredentials(VARIANT_FALSE);
  host.nonScriptable->put_AllowPromptingForCredentials(VARIANT_FALSE);
  BSTR p = SysAllocString(passBuf.data());
  const HRESULT hrPwd = host.nonScriptable->put_ClearTextPassword(p);
  if (p) {
    SecureZeroMemory(p, SysStringByteLen(p));
    SysFreeString(p);
  }
  SecureZeroMemory(passBuf.data(), passBuf.size() * sizeof(wchar_t));
  if (FAILED(hrPwd)) {
    EmitJsonLine("{\"event\":\"error\",\"code\":\"CLEAR_TEXT_PASSWORD_FAILED\",\"hr\":" +
                 JsonEscape(FormatHex32(static_cast<uint32_t>(hrPwd))) + "}");
    return false;
  }
  return true;
}

std::string ExtractJsonField(const std::string& line, const std::string& key) {
  const std::string needle = "\"" + key + "\"";
  size_t pos = line.find(needle);
  if (pos == std::string::npos) return {};
  pos = line.find(':', pos + needle.size());
  if (pos == std::string::npos) return {};
  pos = line.find('"', pos + 1);
  if (pos == std::string::npos) return {};
  std::string out;
  for (size_t i = pos + 1; i < line.size(); ++i) {
    char c = line[i];
    if (c == '\\' && i + 1 < line.size()) {
      out.push_back(line[++i]);
    } else if (c == '"') {
      return out;
    } else {
      out.push_back(c);
    }
  }
  return {};
}

int RunServe(AuthMode authMode, int width, int height, VisibilityMode initialMode, DWORD parentPid) {
  BOOL childEnabled = FALSE;
  if (!WTSIsChildSessionsEnabled(&childEnabled) || !childEnabled) {
    EmitJsonLine("{\"event\":\"error\",\"code\":\"CHILD_SESSIONS_DISABLED\",\"message\":\"Windows Child Sessions are not enabled\"}");
    return 1;
  }

  const HRESULT oleHr = OleInitialize(nullptr);
  if (FAILED(oleHr)) {
    EmitJsonLine("{\"event\":\"error\",\"code\":\"OLE_INIT_FAILED\",\"hr\":" +
                 JsonEscape(FormatHex32(static_cast<uint32_t>(oleHr))) + "}");
    return 1;
  }

  ServeAppState app;
  app.currentMode = initialMode;

  const HINSTANCE hInst = GetModuleHandleW(nullptr);
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = ServeWndProc;
  wc.hInstance = hInst;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_WINDOW + 1);
  wc.lpszClassName = L"WisleBgDesktopHostWindow";
  RegisterClassExW(&wc);

  app.topHwnd = CreateWindowExW(
      0, wc.lpszClassName, L"Wisle 后台桌面预览",
      WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
      80, 60, 500, 330, nullptr, nullptr, hInst, nullptr);
  if (!app.topHwnd) {
    OleUninitialize();
    EmitJsonLine("{\"event\":\"error\",\"code\":\"CREATE_WINDOW_FAILED\"}");
    return 1;
  }
  SetWindowLongPtrW(app.topHwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(&app));
  WTSRegisterSessionNotification(app.topHwnd, NOTIFY_FOR_THIS_SESSION);

  app.containerHwnd = CreateWindowExW(
      0, L"STATIC", L"", WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN,
      0, 0, 500, 330, app.topHwnd, nullptr, hInst, nullptr);

  RdpAxSite::EventCallbacks cbs{};
  cbs.userData = &app;
  cbs.onConnecting = OnServeConnectingCb;
  cbs.onConnected = OnServeConnectedCb;
  cbs.onLoginComplete = OnServeLoginCompleteCb;
  cbs.onDisconnected = OnServeDisconnectedCb;
  cbs.onLogonError = OnServeLogonErrorCb;
  cbs.onWarning = OnServeWarningCb;
  cbs.onFatalError = OnServeFatalErrorCb;
  cbs.onAuthWarning = OnServeAuthWarningCb;

  RdpInitTrace tr;
  if (!InitRdpControlInContainer(app.topHwnd, app.containerHwnd, width, height, cbs, app.host, tr)) {
    app.host.Teardown();
    DestroyWindow(app.topHwnd);
    UnregisterClassW(wc.lpszClassName, hInst);
    OleUninitialize();
    EmitJsonLine("{\"event\":\"error\",\"code\":\"RDP_INIT_FAILED\"}");
    return 1;
  }

  bool proceedConnect = true;
  if (authMode == AuthMode::kCredUi) {
    bool cancelled = false;
    if (!ApplyCredentialsFromCredUi(initialMode == kVisHidden ? nullptr : app.topHwnd, app.host, cancelled)) {
      if (cancelled) {
        EmitJsonLine("{\"event\":\"error\",\"code\":\"AUTH_CANCELLED\",\"message\":\"User cancelled Windows credential prompt\"}");
      }
      proceedConnect = false;
    }
  } else if (authMode == AuthMode::kSso) {
    if (app.host.nonScriptable) {
      app.host.nonScriptable->put_PromptForCredentials(VARIANT_FALSE);
      app.host.nonScriptable->put_AllowPromptingForCredentials(VARIANT_FALSE);
    }
  } else {
    if (app.host.nonScriptable) {
      app.host.nonScriptable->put_PromptForCredentials(VARIANT_TRUE);
      app.host.nonScriptable->put_AllowPromptingForCredentials(VARIANT_TRUE);
    }
  }

  if (!proceedConnect) {
    app.host.Teardown();
    DestroyWindow(app.topHwnd);
    UnregisterClassW(wc.lpszClassName, hInst);
    OleUninitialize();
    return 1;
  }

  ApplyServeVisibility(&app, initialMode, false);
  const HRESULT hrConn = app.host.rdp->Connect();
  if (FAILED(hrConn)) {
    EmitJsonLine("{\"event\":\"error\",\"code\":\"RDP_CONNECT_FAILED\",\"hr\":" +
                 JsonEscape(FormatHex32(static_cast<uint32_t>(hrConn))) + "}");
    app.host.Teardown();
    DestroyWindow(app.topHwnd);
    UnregisterClassW(wc.lpszClassName, hInst);
    OleUninitialize();
    return 1;
  }

  EmitJsonLine(std::string("{\"event\":\"ready\",\"mode\":") + JsonEscape(VisibilityModeName(initialMode)) + "}");

  std::atomic<bool> stopWatchers{false};
  std::thread parentWatcher;
  if (parentPid != 0) {
    parentWatcher = std::thread([&app, &stopWatchers, parentPid]() {
      HANDLE hParent = OpenProcess(SYNCHRONIZE, FALSE, parentPid);
      if (!hParent) return;
      while (!stopWatchers) {
        const DWORD waitRc = WaitForSingleObject(hParent, 300);
        if (waitRc == WAIT_OBJECT_0) {
          PostMessageW(app.topHwnd, WM_APP_PARENT_DIED, 0, 0);
          Sleep(2000);
          LogoffOwnedChildIfAny(&app);
          ExitProcess(0);
        }
      }
      CloseHandle(hParent);
    });
  }

  std::thread stdinReader([&app, &stopWatchers]() {
    std::string line;
    while (!stopWatchers && std::getline(std::cin, line)) {
      if (!line.empty() && line.back() == '\r') line.pop_back();
      if (line.empty()) continue;
      const std::string cmd = ExtractJsonField(line, "cmd");
      if (cmd == "set_visibility") {
        const std::string modeStr = ExtractJsonField(line, "mode");
        VisibilityMode mode = kVisPip;
        if (modeStr == "normal") mode = kVisNormal;
        else if (modeStr == "minimized") mode = kVisMinimized;
        else if (modeStr == "hidden") mode = kVisHidden;
        PostMessageW(app.topHwnd, WM_APP_VISIBILITY, static_cast<WPARAM>(mode), 0);
      } else if (cmd == "focus") {
        PostMessageW(app.topHwnd, WM_APP_FOCUS, 0, 0);
      } else if (cmd == "disconnect") {
        PostMessageW(app.topHwnd, WM_APP_DISCONNECT, 0, 0);
      } else if (cmd == "quit") {
        PostMessageW(app.topHwnd, WM_APP_QUIT, 0, 0);
        break;
      }
    }
    if (!stopWatchers) {
      PostMessageW(app.topHwnd, WM_APP_QUIT, 0, 0);
    }
  });
  stdinReader.detach();

  MSG msg{};
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }

  stopWatchers = true;
  if (parentWatcher.joinable()) parentWatcher.join();

  app.powerGuard.SetActive(false);
  app.host.Teardown();
  if (IsWindow(app.topHwnd)) DestroyWindow(app.topHwnd);
  UnregisterClassW(wc.lpszClassName, hInst);
  OleUninitialize();
  return 0;
}

std::wstring ParseFlagValue(int argc, wchar_t* argv[], const wchar_t* flagName) {
  const std::wstring prefix = std::wstring(flagName) + L"=";
  for (int i = 2; i < argc; ++i) {
    std::wstring arg = argv[i];
    if (_wcsicmp(arg.c_str(), flagName) == 0 && i + 1 < argc) {
      return argv[i + 1];
    }
    if (arg.size() > prefix.size() && _wcsnicmp(arg.c_str(), prefix.c_str(), prefix.size()) == 0) {
      return arg.substr(prefix.size());
    }
  }
  return {};
}

bool HasFlag(int argc, wchar_t* argv[], const wchar_t* flagName) {
  for (int i = 2; i < argc; ++i) {
    if (_wcsicmp(argv[i], flagName) == 0) return true;
  }
  return false;
}

}  // namespace

int wmain(int argc, wchar_t* argv[]) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  SetConsoleOutputCP(CP_UTF8);

  if (argc < 2) {
    std::cerr << "Usage: whale-bg-desktop-host.exe <precheck | --rdp-init-smoke | enable | restore | serve>\n";
    return 2;
  }

  const std::wstring cmd = argv[1];
  if (_wcsicmp(cmd.c_str(), L"precheck") == 0) {
    return RunPrecheck();
  }
  if (_wcsicmp(cmd.c_str(), L"--rdp-init-smoke") == 0) {
    return RunRdpInitSmoke();
  }
  if (_wcsicmp(cmd.c_str(), L"enable") == 0) {
    const std::wstring stateFile = ParseFlagValue(argc, argv, L"--state-file");
    return RunEnable(stateFile, HasFlag(argc, argv, L"--allow-ts-connections"), HasFlag(argc, argv, L"--suppress-minimized"));
  }
  if (_wcsicmp(cmd.c_str(), L"--elevated-enable") == 0) {
    const std::wstring stateFile = ParseFlagValue(argc, argv, L"--state-file");
    return RunElevatedEnable(stateFile, HasFlag(argc, argv, L"--allow-ts-connections"));
  }
  if (_wcsicmp(cmd.c_str(), L"restore") == 0) {
    const std::wstring stateFile = ParseFlagValue(argc, argv, L"--state-file");
    return RunRestore(stateFile);
  }
  if (_wcsicmp(cmd.c_str(), L"--elevated-restore") == 0) {
    const std::wstring stateFile = ParseFlagValue(argc, argv, L"--state-file");
    return RunElevatedRestore(stateFile, false);
  }
  if (_wcsicmp(cmd.c_str(), L"serve") == 0) {
    AuthMode auth = AuthMode::kCredUi;
    const std::wstring authStr = ParseFlagValue(argc, argv, L"--auth");
    if (_wcsicmp(authStr.c_str(), L"sso") == 0) auth = AuthMode::kSso;
    else if (_wcsicmp(authStr.c_str(), L"rdp-ui") == 0) auth = AuthMode::kRdpUi;

    VisibilityMode initialMode = kVisPip;
    const std::wstring modeStr = ParseFlagValue(argc, argv, L"--initial-mode");
    if (_wcsicmp(modeStr.c_str(), L"normal") == 0) initialMode = kVisNormal;
    else if (_wcsicmp(modeStr.c_str(), L"minimized") == 0) initialMode = kVisMinimized;
    else if (_wcsicmp(modeStr.c_str(), L"hidden") == 0) initialMode = kVisHidden;

    int width = 1280;
    int height = 800;
    const std::wstring wStr = ParseFlagValue(argc, argv, L"--width");
    const std::wstring hStr = ParseFlagValue(argc, argv, L"--height");
    if (!wStr.empty()) width = static_cast<int>(std::wcstol(wStr.c_str(), nullptr, 10));
    if (!hStr.empty()) height = static_cast<int>(std::wcstol(hStr.c_str(), nullptr, 10));

    DWORD parentPid = 0;
    const std::wstring pStr = ParseFlagValue(argc, argv, L"--parent-pid");
    if (!pStr.empty()) parentPid = static_cast<DWORD>(std::wcstoul(pStr.c_str(), nullptr, 10));

    return RunServe(auth, width, height, initialMode, parentPid);
  }

  std::cerr << "Unknown command.\n";
  return 2;
}
