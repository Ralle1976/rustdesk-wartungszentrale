#include "core/rustdesk_ops.h"

#include "core/crypto_utils.h"

#include <windows.h>
#include <sddl.h>
#include <shlobj.h>
#include <winhttp.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <fstream>
#include <sstream>

namespace wartung {
namespace {

std::string json_escape(const std::string& input) {
  std::string out;
  out.reserve(input.size() + 8);
  for (unsigned char ch : input) {
    switch (ch) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (ch < 0x20) {
          char buf[7];
          snprintf(buf, sizeof(buf), "\\u%04x", ch);
          out += buf;
        } else {
          out.push_back(static_cast<char>(ch));
        }
        break;
    }
  }
  return out;
}

std::string base64_url_encode(const std::string& bytes) {
  static constexpr char kUrlAlphabet[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  std::string out;
  out.reserve(((bytes.size() + 2) / 3) * 4);
  for (size_t i = 0; i < bytes.size(); i += 3) {
    const unsigned int b0 = static_cast<unsigned char>(bytes[i]);
    const unsigned int b1 = (i + 1 < bytes.size()) ? static_cast<unsigned char>(bytes[i + 1]) : 0;
    const unsigned int b2 = (i + 2 < bytes.size()) ? static_cast<unsigned char>(bytes[i + 2]) : 0;
    const unsigned int triple = (b0 << 16) | (b1 << 8) | b2;
    out.push_back(kUrlAlphabet[(triple >> 18) & 0x3F]);
    out.push_back(kUrlAlphabet[(triple >> 12) & 0x3F]);
    out.push_back((i + 1 < bytes.size()) ? kUrlAlphabet[(triple >> 6) & 0x3F] : '=');
    out.push_back((i + 2 < bytes.size()) ? kUrlAlphabet[triple & 0x3F] : '=');
  }
  return out;
}

std::string trim_copy(std::string s) {
  auto not_ws = [](unsigned char c) { return !std::isspace(c); };
  s.erase(s.begin(), std::find_if(s.begin(), s.end(), not_ws));
  s.erase(std::find_if(s.rbegin(), s.rend(), not_ws).base(), s.end());
  return s;
}

bool is_digits_min4(const std::string& s) {
  if (s.size() < 4) return false;
  for (unsigned char ch : s) {
    if (!std::isdigit(ch)) return false;
  }
  return true;
}

std::filesystem::path program_files_rustdesk_exe() {
  wchar_t* pf = nullptr;
  std::filesystem::path base;
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_ProgramFiles, 0, nullptr, &pf)) && pf) {
    base = std::filesystem::path(pf);
    CoTaskMemFree(pf);
  } else {
    base = std::filesystem::path(L"C:\\Program Files");
  }
  return base / L"RustDesk" / L"rustdesk.exe";
}

bool is_rustdesk_service_present() {
  SC_HANDLE scm = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
  if (!scm) return false;
  SC_HANDLE svc = OpenServiceW(scm, L"RustDesk", SERVICE_QUERY_STATUS);
  bool exists = (svc != nullptr);
  if (svc) CloseServiceHandle(svc);
  CloseServiceHandle(scm);
  return exists;
}

bool is_rustdesk_service_running() {
  SC_HANDLE scm = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
  if (!scm) return false;
  SC_HANDLE svc = OpenServiceW(scm, L"RustDesk", SERVICE_QUERY_STATUS);
  bool running = false;
  if (svc) {
    SERVICE_STATUS_PROCESS ssp{};
    DWORD needed = 0;
    if (QueryServiceStatusEx(svc, SC_STATUS_PROCESS_INFO, reinterpret_cast<LPBYTE>(&ssp),
                             sizeof(ssp), &needed)) {
      running = (ssp.dwCurrentState == SERVICE_RUNNING);
    }
    CloseServiceHandle(svc);
  }
  CloseServiceHandle(scm);
  return running;
}

ProcessResult invoke_rustdesk_cli(const std::filesystem::path& exe,
                                  const std::vector<std::string>& args,
                                  std::string& out_error) {
  ProcessResult res = run_process_hidden(exe, args);
  if (!res.launch_ok || res.exit_code != 0 || is_rustdesk_error_output(res.output)) {
    std::ostringstream oss;
    oss << "rustdesk.exe " << (args.empty() ? "" : args[0]) << " fehlgeschlagen";
    if (!res.output.empty()) {
      oss << ": " << res.output;
    }
    out_error = oss.str();
  }
  return res;
}

bool launch_detached_process(const std::filesystem::path& exe, std::string& out_error) {
  std::wstring cmd = quote_win32_arg(exe.wstring());
  STARTUPINFOW si{};
  si.cb = sizeof(si);
  PROCESS_INFORMATION pi{};
  std::vector<wchar_t> cmd_buf(cmd.begin(), cmd.end());
  cmd_buf.push_back(L'\0');

  if (!CreateProcessW(exe.c_str(), cmd_buf.data(), nullptr, nullptr, FALSE,
                      DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP, nullptr,
                      exe.parent_path().c_str(), &si, &pi)) {
    out_error = "QuickSupport konnte nicht gestartet werden (Code " +
                std::to_string(GetLastError()) + ").";
    return false;
  }
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
  return true;
}

bool post_enrollment_winhttp(const OneClickConfig& cfg,
                             const FestzugangResult& res,
                             std::string& out_note) {
  if (cfg.enrollment_url.empty()) return false;
  std::wstring wurl = utf8_to_wide(cfg.enrollment_url);
  URL_COMPONENTS uc{};
  uc.dwStructSize = sizeof(uc);
  uc.dwSchemeLength = static_cast<DWORD>(-1);
  uc.dwHostNameLength = static_cast<DWORD>(-1);
  uc.dwUrlPathLength = static_cast<DWORD>(-1);
  uc.dwExtraInfoLength = static_cast<DWORD>(-1);
  if (!WinHttpCrackUrl(wurl.c_str(), static_cast<DWORD>(wurl.size()), 0, &uc) ||
      uc.nScheme != INTERNET_SCHEME_HTTPS) {
    out_note = "Enrollment-URL ungueltig oder kein HTTPS.";
    return false;
  }

  std::wstring host(uc.lpszHostName, uc.dwHostNameLength);
  std::wstring path(uc.lpszUrlPath ? uc.lpszUrlPath : L"/",
                    uc.dwUrlPathLength ? uc.dwUrlPathLength : 1);
  if (uc.lpszExtraInfo && uc.dwExtraInfoLength > 0) {
    path.append(uc.lpszExtraInfo, uc.dwExtraInfoLength);
  }

  std::ostringstream body;
  body << "{\"rustdeskId\":\"" << json_escape(res.rustdesk_id) << "\","
       << "\"profile\":\"" << json_escape(res.profile) << "\","
       << "\"server\":\"" << json_escape(res.server) << "\","
       << "\"operator\":\"" << json_escape(cfg.operator_name) << "\"}";
  const std::string payload = body.str();

  HINTERNET session = WinHttpOpen(L"Wartungszentrale-OneClick/1.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                                  WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
  if (!session) {
    out_note = "WinHttpOpen fehlgeschlagen.";
    return false;
  }
  HINTERNET conn = WinHttpConnect(session, host.c_str(), uc.nPort, 0);
  if (!conn) {
    WinHttpCloseHandle(session);
    out_note = "Enrollment-Verbindung zum Server fehlgeschlagen.";
    return false;
  }
  HINTERNET req = WinHttpOpenRequest(conn, L"POST", path.c_str(), nullptr, WINHTTP_NO_REFERER,
                                     WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE);
  if (!req) {
    WinHttpCloseHandle(conn);
    WinHttpCloseHandle(session);
    out_note = "Enrollment-Request fehlgeschlagen.";
    return false;
  }

  std::wstring headers = L"Content-Type: application/json\r\n";
  if (!cfg.enrollment_token.empty()) {
    headers += L"Authorization: Bearer " + utf8_to_wide(cfg.enrollment_token) + L"\r\n";
  }

  BOOL ok = WinHttpSendRequest(req, headers.c_str(), static_cast<DWORD>(headers.size()),
                               const_cast<char*>(payload.data()),
                               static_cast<DWORD>(payload.size()),
                               static_cast<DWORD>(payload.size()), 0);
  if (ok) ok = WinHttpReceiveResponse(req, nullptr);
  DWORD status_code = 0;
  DWORD sc_len = sizeof(status_code);
  if (ok) {
    WinHttpQueryHeaders(req, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                        nullptr, &status_code, &sc_len, nullptr);
  }
  WinHttpCloseHandle(req);
  WinHttpCloseHandle(conn);
  WinHttpCloseHandle(session);

  if (!ok || status_code < 200 || status_code >= 300) {
    out_note = "Enrollment HTTP " + std::to_string(status_code) + " (Zugangsdaten lokal sichtbar).";
    return false;
  }
  out_note = "Geraet automatisch in Wartungszentrale angemeldet.";
  return true;
}

}  // namespace

std::wstring utf8_to_wide(const std::string& s) {
  if (s.empty()) return L"";
  const int needed = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
  if (needed <= 0) return L"";
  std::wstring w(static_cast<size_t>(needed), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), w.data(), needed);
  return w;
}

std::string wide_to_utf8(const std::wstring& w) {
  if (w.empty()) return "";
  const int needed =
      WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
  if (needed <= 0) return "";
  std::string s(static_cast<size_t>(needed), '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), s.data(), needed, nullptr, nullptr);
  return s;
}

std::wstring quote_win32_arg(const std::wstring& arg) {
  if (arg.empty()) return L"\"\"";
  const bool needs_quotes = (arg.find_first_of(L" \t\n\v\"") != std::wstring::npos);
  if (!needs_quotes) return arg;

  std::wstring out = L"\"";
  for (auto it = arg.begin();; ++it) {
    unsigned int num_bs = 0;
    while (it != arg.end() && *it == L'\\') {
      ++it;
      ++num_bs;
    }
    if (it == arg.end()) {
      out.append(num_bs * 2, L'\\');
      break;
    } else if (*it == L'"') {
      out.append(num_bs * 2 + 1, L'\\');
      out.push_back(L'"');
    } else {
      out.append(num_bs, L'\\');
      out.push_back(*it);
    }
  }
  out.push_back(L'"');
  return out;
}

bool is_rustdesk_error_output(const std::string& text) {
  return text.find("required!") != std::string::npos ||
         text.find("disabled!") != std::string::npos ||
         text.find("Cannot ") != std::string::npos;
}

std::string encode_spontan_filename(const std::string& server,
                                    const std::string& key,
                                    const std::string& relay_server,
                                    const std::string& api_server) {
  // Mirrors RustDesk upstream custom_server.rs:
  // rustdesk--<reversed_URL_SAFE_base64(json)>.exe
  // URL_SAFE base64 uses '-' and '_' instead of '+' and '/', keeping 100% NTFS path safety.
  std::ostringstream json;
  json << "{\"host\":\"" << json_escape(server) << "\","
       << "\"relay\":\"" << json_escape(relay_server) << "\","
       << "\"api\":\"" << json_escape(api_server) << "\","
       << "\"key\":\"" << json_escape(key) << "\"}";
  std::string b64 = base64_url_encode(json.str());
  std::reverse(b64.begin(), b64.end());
  return "rustdesk--" + b64 + ".exe";
}

ProcessResult run_process_hidden(const std::filesystem::path& exe,
                                 const std::vector<std::string>& args) {
  ProcessResult res;
  SECURITY_ATTRIBUTES sa{};
  sa.nLength = sizeof(sa);
  sa.bInheritHandle = TRUE;

  HANDLE read_pipe = nullptr;
  HANDLE write_pipe = nullptr;
  if (!CreatePipe(&read_pipe, &write_pipe, &sa, 0)) {
    return res;
  }
  SetHandleInformation(read_pipe, HANDLE_FLAG_INHERIT, 0);

  std::wstring cmd = quote_win32_arg(exe.wstring());
  for (const std::string& a : args) {
    cmd.push_back(L' ');
    cmd += quote_win32_arg(utf8_to_wide(a));
  }

  STARTUPINFOW si{};
  si.cb = sizeof(si);
  si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
  si.wShowWindow = SW_HIDE;
  si.hStdOutput = write_pipe;
  si.hStdError = write_pipe;

  PROCESS_INFORMATION pi{};
  std::vector<wchar_t> cmd_buf(cmd.begin(), cmd.end());
  cmd_buf.push_back(L'\0');

  if (!CreateProcessW(exe.c_str(), cmd_buf.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW,
                      nullptr, nullptr, &si, &pi)) {
    CloseHandle(write_pipe);
    CloseHandle(read_pipe);
    return res;
  }
  CloseHandle(write_pipe);
  res.launch_ok = true;

  std::string raw;
  std::array<char, 4096> buf{};
  DWORD bytes_read = 0;
  while (ReadFile(read_pipe, buf.data(), static_cast<DWORD>(buf.size()), &bytes_read, nullptr) &&
         bytes_read > 0) {
    raw.append(buf.data(), bytes_read);
  }
  CloseHandle(read_pipe);

  WaitForSingleObject(pi.hProcess, 120000);
  DWORD ec = 1;
  GetExitCodeProcess(pi.hProcess, &ec);
  res.exit_code = static_cast<int>(ec);
  res.output = trim_copy(raw);

  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
  return res;
}

bool download_file_winhttp(const std::string& url,
                           const std::filesystem::path& dest_path,
                           const ProgressCallback& progress,
                           std::string& out_error) {
  if (url.rfind("https://", 0) != 0) {
    out_error = "Download-URL muss HTTPS verwenden.";
    return false;
  }

  std::wstring wurl = utf8_to_wide(url);
  URL_COMPONENTS uc{};
  uc.dwStructSize = sizeof(uc);
  uc.dwSchemeLength = static_cast<DWORD>(-1);
  uc.dwHostNameLength = static_cast<DWORD>(-1);
  uc.dwUrlPathLength = static_cast<DWORD>(-1);
  uc.dwExtraInfoLength = static_cast<DWORD>(-1);
  if (!WinHttpCrackUrl(wurl.c_str(), static_cast<DWORD>(wurl.size()), 0, &uc)) {
    out_error = "Download-URL konnte nicht geparst werden.";
    return false;
  }

  std::wstring host(uc.lpszHostName, uc.dwHostNameLength);
  std::wstring path(uc.lpszUrlPath ? uc.lpszUrlPath : L"/",
                    uc.dwUrlPathLength ? uc.dwUrlPathLength : 1);
  if (uc.lpszExtraInfo && uc.dwExtraInfoLength > 0) {
    path.append(uc.lpszExtraInfo, uc.dwExtraInfoLength);
  }

  HINTERNET session = WinHttpOpen(L"Wartungszentrale-OneClick/1.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                                  WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
  if (!session) {
    out_error = "WinHTTP-Initialisierung fehlgeschlagen.";
    return false;
  }

  HINTERNET conn = WinHttpConnect(session, host.c_str(), uc.nPort, 0);
  if (!conn) {
    WinHttpCloseHandle(session);
    out_error = "Verbindung zum Download-Server fehlgeschlagen.";
    return false;
  }

  HINTERNET req = WinHttpOpenRequest(conn, L"GET", path.c_str(), nullptr, WINHTTP_NO_REFERER,
                                     WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE);
  if (!req) {
    WinHttpCloseHandle(conn);
    WinHttpCloseHandle(session);
    out_error = "Download-Request konnte nicht geoeffnet werden.";
    return false;
  }

  bool ok = WinHttpSendRequest(req, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
            WinHttpReceiveResponse(req, nullptr);
  DWORD status_code = 0;
  DWORD sc_size = sizeof(status_code);
  if (ok) {
    WinHttpQueryHeaders(req, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                        nullptr, &status_code, &sc_size, nullptr);
  }
  if (!ok || status_code != 200) {
    WinHttpCloseHandle(req);
    WinHttpCloseHandle(conn);
    WinHttpCloseHandle(session);
    out_error = "Download fehlgeschlagen (HTTP " + std::to_string(status_code) + ").";
    return false;
  }

  DWORD content_len = 0;
  DWORD cl_size = sizeof(content_len);
  WinHttpQueryHeaders(req, WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER,
                      nullptr, &content_len, &cl_size, nullptr);

  std::filesystem::create_directories(dest_path.parent_path());
  const std::filesystem::path tmp_path = dest_path.wstring() + L".part";
  std::ofstream out(tmp_path, std::ios::binary | std::ios::trunc);
  if (!out) {
    WinHttpCloseHandle(req);
    WinHttpCloseHandle(conn);
    WinHttpCloseHandle(session);
    out_error = "Temporaere Download-Datei konnte nicht geschrieben werden.";
    return false;
  }

  std::array<char, 32768> buf{};
  DWORD downloaded = 0;
  while (true) {
    DWORD avail = 0;
    if (!WinHttpQueryDataAvailable(req, &avail)) {
      ok = false;
      break;
    }
    if (avail == 0) break;
    DWORD to_read = (std::min)(avail, static_cast<DWORD>(buf.size()));
    DWORD read = 0;
    if (!WinHttpReadData(req, buf.data(), to_read, &read)) {
      ok = false;
      break;
    }
    if (read == 0) break;
    out.write(buf.data(), static_cast<std::streamsize>(read));
    if (!out) {
      ok = false;
      break;
    }
    downloaded += read;
    if (progress && content_len > 0) {
      int pct = 10 + static_cast<int>((static_cast<double>(downloaded) / content_len) * 35.0);
      progress(pct, "Lade offiziellen RustDesk-Client (" +
                        std::to_string(downloaded / (1024 * 1024)) + " MB)...");
    }
  }
  out.close();

  WinHttpCloseHandle(req);
  WinHttpCloseHandle(conn);
  WinHttpCloseHandle(session);

  if (!ok) {
    std::error_code ec;
    std::filesystem::remove(tmp_path, ec);
    out_error = "Download unterbrochen.";
    return false;
  }

  std::error_code ec;
  std::filesystem::rename(tmp_path, dest_path, ec);
  if (ec) {
    std::filesystem::remove(dest_path, ec);
    ec.clear();
    std::filesystem::rename(tmp_path, dest_path, ec);
    if (ec) {
      std::filesystem::remove(tmp_path, ec);
      out_error = "Download-Datei konnte nicht finalisiert werden.";
      return false;
    }
  }
  return true;
}

bool stage_verified_rustdesk_binary(const OneClickConfig& cfg,
                                     const std::filesystem::path& dest_path,
                                     bool dry_run,
                                     const ProgressCallback& progress,
                                     std::string& out_error) {
  std::vector<std::uint8_t> embedded;
  if (read_embedded_binary_from_module(embedded)) {
    if (progress) progress(15, "Pruefe eingebettetes RustDesk-Paket...");
    const std::string actual = sha256_bytes(embedded.data(), embedded.size());
    if (actual != to_lower_ascii(cfg.rustdesk_sha256)) {
      out_error = "SHA-256 der eingebetteten RustDesk-Datei stimmt nicht. Abbruch.";
      return false;
    }
    if (dry_run) return true;
    std::filesystem::create_directories(dest_path.parent_path());
    std::ofstream out(dest_path, std::ios::binary | std::ios::trunc);
    if (!out) {
      out_error = "Eingebettete RustDesk-Datei konnte nicht entpackt werden.";
      return false;
    }
    out.write(reinterpret_cast<const char*>(embedded.data()),
              static_cast<std::streamsize>(embedded.size()));
    out.close();
    return static_cast<bool>(out);
  }

  if (dry_run) {
    if (progress) progress(25, "[Trockenlauf] Download-URL & SHA-256 Vertrag validiert.");
    return true;
  }

  if (progress) progress(10, "Lade offiziellen RustDesk-Client herunter...");
  if (!download_file_winhttp(cfg.rustdesk_download_url, dest_path, progress, out_error)) {
    return false;
  }

  if (progress) progress(48, "Pruefe SHA-256 Pruefsumme...");
  std::string actual_hex;
  if (!sha256_file(dest_path, actual_hex, out_error)) {
    std::error_code ec;
    std::filesystem::remove(dest_path, ec);
    return false;
  }
  if (actual_hex != to_lower_ascii(cfg.rustdesk_sha256)) {
    std::error_code ec;
    std::filesystem::remove(dest_path, ec);
    out_error = "Pruefsumme stimmt nicht (erwartet " + cfg.rustdesk_sha256 + ", gefunden " +
                actual_hex + "). Datei wurde geloescht.";
    return false;
  }
  return true;
}

SpontanResult run_spontan_workflow(const OneClickConfig& cfg,
                                   bool dry_run,
                                   const ProgressCallback& progress) {
  SpontanResult res;
  std::string err;
  OneClickConfig normalized = cfg;
  normalized.mode = "spontan";
  if (!validate_config(normalized, err)) {
    res.error = err;
    return res;
  }

  std::filesystem::path temp_dir = std::filesystem::temp_directory_path() / L"wartung-spontan";
  std::string exe_name = encode_spontan_filename(
      normalized.server, normalized.key, normalized.relay_server, normalized.api_server);
  res.staged_exe = temp_dir / utf8_to_wide(exe_name);

  if (!stage_verified_rustdesk_binary(normalized, res.staged_exe, dry_run, progress, err)) {
    res.error = err;
    return res;
  }

  if (dry_run) {
    if (progress) progress(100, "Trockenlauf erfolgreich: Spontan-Client geprueft.");
    res.ok = true;
    return res;
  }

  if (progress) progress(85, "Starte Spontan-Fernwartung ohne Installation...");
  if (!launch_detached_process(res.staged_exe, err)) {
    res.error = err;
    return res;
  }
  if (progress) progress(100, "Spontan-Fernwartung gestartet. Bitte ID am Bildschirm durchgeben.");
  res.ok = true;
  return res;
}

FestzugangResult run_festzugang_workflow(const OneClickConfig& cfg,
                                         bool dry_run,
                                         const ProgressCallback& progress) {
  FestzugangResult res;
  res.server = cfg.server;
  res.profile = cfg.profile;

  std::string err;
  OneClickConfig normalized = cfg;
  normalized.mode = "festzugang";
  if (!validate_config(normalized, err)) {
    res.error = err;
    return res;
  }

  const std::string approve_mode = (normalized.profile == "server") ? "password" : "click";
  std::filesystem::path installer_path =
      std::filesystem::temp_directory_path() / L"wartung-setup" / L"rustdesk-1.5.3-x86_64.exe";

  if (!stage_verified_rustdesk_binary(normalized, installer_path, dry_run, progress, err)) {
    res.error = err;
    return res;
  }

  if (dry_run) {
    if (progress) progress(65, "[Trockenlauf] Generiere 20-stelliges Zufallspasswort...");
    if (!generate_permanent_password(20, res.permanent_password, err)) {
      res.error = err;
      return res;
    }
    res.rustdesk_id = "000000000";
    if (progress) progress(100, "Trockenlauf abgeschlossen (keine Systemaenderung).");
    res.ok = true;
    return res;
  }

  const std::filesystem::path exe = program_files_rustdesk_exe();
  if (std::filesystem::exists(exe)) {
    if (progress) progress(55, "RustDesk bereits installiert — uebernehme Haertung & Server...");
  } else {
    if (progress) progress(55, "Installiere RustDesk-Dienst im Hintergrund...");
    ProcessResult inst = run_process_hidden(installer_path, {"--silent-install"});
    if (!inst.launch_ok) {
      res.error = "RustDesk-Installer konnte nicht gestartet werden.";
      return res;
    }
    const ULONGLONG deadline = GetTickCount64() + 300000ULL;
    while (!(std::filesystem::exists(exe) && is_rustdesk_service_present()) &&
           GetTickCount64() < deadline) {
      Sleep(1500);
    }
    if (!std::filesystem::exists(exe)) {
      res.error = "RustDesk wurde innerhalb von 5 Minuten nicht installiert.";
      return res;
    }
  }

  if (progress) progress(65, "Warte auf laufenden RustDesk-Dienst...");
  const ULONGLONG svc_deadline = GetTickCount64() + 60000ULL;
  while (!is_rustdesk_service_running() && GetTickCount64() < svc_deadline) {
    Sleep(1500);
  }
  Sleep(4000);

  if (progress) progress(72, "Konfiguriere Serveradresse und Schluessel...");
  invoke_rustdesk_cli(exe, {"--config", "host=" + normalized.server + ",key=" + normalized.key}, err);
  if (!err.empty()) {
    res.error = err;
    return res;
  }

  if (progress) progress(78, "Setze Zustimmungs-Modus und Haertung...");
  std::vector<std::pair<std::string, std::string>> opts = {
      {"approve-mode", approve_mode},
      {"verification-method", "use-permanent-password"},
      {"enable-lan-discovery", "N"},
      {"direct-server", "N"},
      {"allow-remote-config-modification", "N"},
      {"allow-auto-disconnect", "Y"},
  };
  if (!normalized.relay_server.empty()) {
    opts.emplace_back("relay-server", normalized.relay_server);
  }
  if (!normalized.api_server.empty()) {
    opts.emplace_back("api-server", normalized.api_server);
  }
  for (const auto& kv : opts) {
    invoke_rustdesk_cli(exe, {"--option", kv.first, kv.second}, err);
    if (!err.empty()) {
      res.error = err;
      return res;
    }
  }

  if (progress) progress(85, "Erzeuge 20-stelliges Geraete-Passwort...");
  std::string pw;
  if (!generate_permanent_password(20, pw, err)) {
    res.error = err;
    return res;
  }
  ProcessResult pw_res = invoke_rustdesk_cli(exe, {"--password", pw}, err);
  if (!err.empty() || pw_res.output.find("Done") == std::string::npos) {
    res.error = err.empty() ? "Passwort konnte nicht gesetzt werden." : err;
    return res;
  }
  // Password is now active on the device; retain it even if later checks fail.
  res.permanent_password = pw;

  if (progress) progress(92, "Pruefe alle Einstellungen am Dienst gegen...");
  std::vector<std::pair<std::string, std::string>> verify_checks = {
      {"custom-rendezvous-server", normalized.server},
      {"key", normalized.key},
      {"approve-mode", approve_mode},
      {"verification-method", "use-permanent-password"},
      {"enable-lan-discovery", "N"},
      {"direct-server", "N"},
      {"allow-remote-config-modification", "N"},
      {"allow-auto-disconnect", "Y"},
  };
  if (!normalized.relay_server.empty()) {
    verify_checks.emplace_back("relay-server", normalized.relay_server);
  }
  if (!normalized.api_server.empty()) {
    verify_checks.emplace_back("api-server", normalized.api_server);
  }
  for (const auto& kv : verify_checks) {
    ProcessResult chk = invoke_rustdesk_cli(exe, {"--option", kv.first}, err);
    if (!err.empty()) {
      res.error = err;
      return res;
    }
    if (chk.output != kv.second) {
      res.error = "Einstellung '" + kv.first + "' hat Wert '" + chk.output + "' statt '" +
                  kv.second + "'.";
      return res;
    }
  }

  if (progress) progress(96, "Lese Geraete-ID aus...");
  ProcessResult id_res = invoke_rustdesk_cli(exe, {"--get-id"}, err);
  if (!err.empty() || !is_digits_min4(id_res.output)) {
    res.error = err.empty() ? ("Ungueltige RustDesk-ID: " + id_res.output) : err;
    return res;
  }
  res.rustdesk_id = id_res.output;

  if (!normalized.enrollment_url.empty()) {
    if (progress) progress(98, "Melde Geraet an Wartungszentrale an...");
    res.enrolled = post_enrollment_winhttp(normalized, res, res.enrollment_note);
  }

  if (progress) progress(100, "Einrichtung erfolgreich abgeschlossen.");
  res.ok = true;
  return res;
}

bool write_restricted_credentials_file(const std::filesystem::path& path,
                                       const FestzugangResult& res,
                                       std::string& out_error) {
  HANDLE hToken = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &hToken)) {
    out_error = "Benutzer-Token konnte nicht gelesen werden.";
    return false;
  }
  DWORD len = 0;
  GetTokenInformation(hToken, TokenUser, nullptr, 0, &len);
  std::vector<std::uint8_t> buf(len);
  if (!GetTokenInformation(hToken, TokenUser, buf.data(), len, &len)) {
    CloseHandle(hToken);
    out_error = "Benutzer-SID konnte nicht gelesen werden.";
    return false;
  }
  CloseHandle(hToken);

  LPWSTR user_sid_str = nullptr;
  const auto* tu = reinterpret_cast<const TOKEN_USER*>(buf.data());
  if (!ConvertSidToStringSidW(tu->User.Sid, &user_sid_str) || !user_sid_str) {
    out_error = "SID-Konvertierung fehlgeschlagen.";
    return false;
  }

  // Protected SDDL DACL: Current User (FA), SYSTEM (FA), Administrators (FA), no inheritance.
  std::wstring sddl = L"D:P(A;;FA;;;" + std::wstring(user_sid_str) +
                      L")(A;;FA;;;SY)(A;;FA;;;BA)";
  LocalFree(user_sid_str);

  PSECURITY_DESCRIPTOR sd = nullptr;
  if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl.c_str(), SDDL_REVISION_1, &sd,
                                                          nullptr)) {
    out_error = "Restriktive SDDL-ACL konnte nicht erstellt werden.";
    return false;
  }

  SECURITY_ATTRIBUTES sa{};
  sa.nLength = sizeof(sa);
  sa.lpSecurityDescriptor = sd;
  sa.bInheritHandle = FALSE;

  HANDLE hFile = CreateFileW(path.c_str(), GENERIC_WRITE, 0, &sa, CREATE_ALWAYS,
                             FILE_ATTRIBUTE_NORMAL, nullptr);
  LocalFree(sd);
  if (hFile == INVALID_HANDLE_VALUE) {
    out_error = "Datei konnte nicht mit geschuetzten Rechten angelegt werden.";
    return false;
  }

  std::ostringstream report;
  report << "RustDesk-ID: " << res.rustdesk_id << "\r\n"
         << "Geraetetyp: " << (res.profile == "server" ? "Server" : "Arbeitsplatz") << "\r\n"
         << "Passwort: " << res.permanent_password << "\r\n"
         << "Server: " << res.server << "\r\n";
  const std::string bytes = report.str();
  DWORD written = 0;
  BOOL ok = WriteFile(hFile, bytes.data(), static_cast<DWORD>(bytes.size()), &written, nullptr);
  CloseHandle(hFile);
  if (!ok || written != bytes.size()) {
    out_error = "Zugangsdaten konnten nicht vollstaendig geschrieben werden.";
    return false;
  }
  return true;
}

}  // namespace wartung
