#include "core/config_payload.h"

#include <windows.h>

#include <cctype>
#include <fstream>
#include <sstream>

namespace wartung {
namespace {

bool is_valid_base64_public_key(const std::string& key) {
  if (key.size() != 44 || key.back() != '=') {
    return false;
  }
  for (size_t i = 0; i < 43; ++i) {
    const unsigned char ch = static_cast<unsigned char>(key[i]);
    const bool ok = std::isalnum(ch) || ch == '+' || ch == '/';
    if (!ok) return false;
  }
  return true;
}

bool contains_whitespace_or_comma(const std::string& s) {
  for (unsigned char ch : s) {
    if (std::isspace(ch) || ch == ',' || ch == '"' || ch == '\'' || ch == '<' || ch == '>' ||
        ch == '|') {
      return true;
    }
  }
  return false;
}

bool is_hex64(const std::string& s) {
  if (s.size() != 64) return false;
  for (unsigned char ch : s) {
    if (!std::isxdigit(ch)) return false;
  }
  return true;
}

std::string escape_json(const std::string& input) {
  std::string out;
  out.reserve(input.size() + 8);
  for (unsigned char ch : input) {
    switch (ch) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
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

bool skip_ws(const std::string& s, size_t& i) {
  while (i < s.size() && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n')) {
    ++i;
  }
  return i < s.size();
}

bool parse_json_string(const std::string& s, size_t& i, std::string& out) {
  if (i >= s.size() || s[i] != '"') return false;
  ++i;
  out.clear();
  while (i < s.size()) {
    char c = s[i++];
    if (c == '"') return true;
    if (c == '\\') {
      if (i >= s.size()) return false;
      char esc = s[i++];
      switch (esc) {
        case '"': out.push_back('"'); break;
        case '\\': out.push_back('\\'); break;
        case '/': out.push_back('/'); break;
        case 'b': out.push_back('\b'); break;
        case 'f': out.push_back('\f'); break;
        case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break;
        case 't': out.push_back('\t'); break;
        case 'u': {
          if (i + 4 > s.size()) return false;
          unsigned int cp = 0;
          for (int k = 0; k < 4; ++k) {
            char hc = s[i++];
            cp <<= 4;
            if (hc >= '0' && hc <= '9') cp |= static_cast<unsigned int>(hc - '0');
            else if (hc >= 'a' && hc <= 'f') cp |= static_cast<unsigned int>(hc - 'a' + 10);
            else if (hc >= 'A' && hc <= 'F') cp |= static_cast<unsigned int>(hc - 'A' + 10);
            else return false;
          }
          if (cp < 0x80) {
            out.push_back(static_cast<char>(cp));
          } else if (cp < 0x800) {
            out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
          } else {
            out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
          }
          break;
        }
        default: return false;
      }
    } else {
      out.push_back(c);
    }
  }
  return false;
}

}  // namespace

std::string serialize_config_json(const OneClickConfig& cfg) {
  std::ostringstream oss;
  oss << "{\n"
      << "  \"mode\": \"" << escape_json(cfg.mode) << "\",\n"
      << "  \"profile\": \"" << escape_json(cfg.profile) << "\",\n"
      << "  \"server\": \"" << escape_json(cfg.server) << "\",\n"
      << "  \"relay_server\": \"" << escape_json(cfg.relay_server) << "\",\n"
      << "  \"api_server\": \"" << escape_json(cfg.api_server) << "\",\n"
      << "  \"key\": \"" << escape_json(cfg.key) << "\",\n"
      << "  \"operator_name\": \"" << escape_json(cfg.operator_name) << "\",\n"
      << "  \"enrollment_url\": \"" << escape_json(cfg.enrollment_url) << "\",\n"
      << "  \"enrollment_token\": \"" << escape_json(cfg.enrollment_token) << "\",\n"
      << "  \"rustdesk_version\": \"" << escape_json(cfg.rustdesk_version) << "\",\n"
      << "  \"rustdesk_sha256\": \"" << escape_json(cfg.rustdesk_sha256) << "\",\n"
      << "  \"rustdesk_download_url\": \"" << escape_json(cfg.rustdesk_download_url) << "\"\n"
      << "}\n";
  return oss.str();
}

bool parse_config_json(const std::string& json_text, OneClickConfig& out_cfg, std::string& out_error) {
  OneClickConfig cfg;
  size_t i = 0;
  if (!skip_ws(json_text, i) || json_text[i] != '{') {
    out_error = "Ungueltiges JSON: '{' erwartet.";
    return false;
  }
  ++i;
  if (!skip_ws(json_text, i)) {
    out_error = "Unerwartetes Ende in Konfigurations-JSON.";
    return false;
  }
  if (json_text[i] == '}') {
    out_cfg = cfg;
    return true;
  }

  while (true) {
    if (!skip_ws(json_text, i)) {
      out_error = "Unerwartetes Ende beim Lesen eines JSON-Schluessels.";
      return false;
    }
    std::string k;
    if (!parse_json_string(json_text, i, k)) {
      out_error = "Ungueltiger JSON-Schluessel.";
      return false;
    }
    if (!skip_ws(json_text, i) || json_text[i] != ':') {
      out_error = "Doppelpunkt ':' nach JSON-Schluessel erwartet.";
      return false;
    }
    ++i;
    if (!skip_ws(json_text, i)) {
      out_error = "Wert nach ':' erwartet.";
      return false;
    }
    std::string v;
    if (!parse_json_string(json_text, i, v)) {
      out_error = "Alle Konfigurationswerte muessen JSON-Strings sein.";
      return false;
    }

    if (k == "mode") cfg.mode = v;
    else if (k == "profile") cfg.profile = v;
    else if (k == "server") cfg.server = v;
    else if (k == "relay_server") cfg.relay_server = v;
    else if (k == "api_server") cfg.api_server = v;
    else if (k == "key") cfg.key = v;
    else if (k == "operator_name") cfg.operator_name = v;
    else if (k == "enrollment_url") cfg.enrollment_url = v;
    else if (k == "enrollment_token") cfg.enrollment_token = v;
    else if (k == "rustdesk_version") cfg.rustdesk_version = v;
    else if (k == "rustdesk_sha256") cfg.rustdesk_sha256 = v;
    else if (k == "rustdesk_download_url") cfg.rustdesk_download_url = v;

    if (!skip_ws(json_text, i)) {
      out_error = "Unerwartetes Ende im JSON-Objekt.";
      return false;
    }
    if (json_text[i] == ',') {
      ++i;
      continue;
    }
    if (json_text[i] == '}') {
      ++i;
      break;
    }
    out_error = "',' oder '}' im JSON-Objekt erwartet.";
    return false;
  }

  out_cfg = cfg;
  return true;
}

bool validate_config(const OneClickConfig& cfg, std::string& out_error) {
  if (cfg.mode != "spontan" && cfg.mode != "festzugang") {
    out_error = "Ungueltiger Modus: erlaubt sind 'spontan' oder 'festzugang'.";
    return false;
  }
  if (cfg.profile != "workstation" && cfg.profile != "server") {
    out_error = "Ungueltiges Profil: erlaubt sind 'workstation' oder 'server'.";
    return false;
  }
  if (cfg.server.empty() || cfg.server.find("__RUSTDESK_") != std::string::npos) {
    out_error = "Serveradresse fehlt oder enthaelt unaufgeloesten Platzhalter.";
    return false;
  }
  if (contains_whitespace_or_comma(cfg.server) || cfg.server.find('/') != std::string::npos ||
      cfg.server.find('\\') != std::string::npos) {
    out_error = "Serveradresse enthaelt unzulaessige Zeichen.";
    return false;
  }
  if (!cfg.relay_server.empty()) {
    if (contains_whitespace_or_comma(cfg.relay_server) ||
        cfg.relay_server.find('/') != std::string::npos ||
        cfg.relay_server.find('\\') != std::string::npos) {
      out_error = "Relay-Adresse enthaelt unzulaessige Zeichen.";
      return false;
    }
  }
  if (!cfg.api_server.empty()) {
    if (cfg.api_server.rfind("https://", 0) != 0 ||
        contains_whitespace_or_comma(cfg.api_server)) {
      out_error = "API-Server-URL muss mit https:// beginnen und darf keine Leerzeichen enthalten.";
      return false;
    }
  }
  if (cfg.key.empty() || cfg.key.find("__RUSTDESK_") != std::string::npos) {
    out_error = "Oeffentlicher Schluessel fehlt oder enthaelt Platzhalter.";
    return false;
  }
  if (!is_valid_base64_public_key(cfg.key)) {
    out_error = "Oeffentlicher Schluessel muss ein 44-stelliger Base64-Ed25519-Key sein.";
    return false;
  }
  if (!cfg.enrollment_url.empty()) {
    if (cfg.enrollment_url.rfind("https://", 0) != 0 ||
        contains_whitespace_or_comma(cfg.enrollment_url)) {
      out_error = "Enrollment-URL muss mit https:// beginnen und darf keine Leerzeichen enthalten.";
      return false;
    }
  }
  if (!is_hex64(cfg.rustdesk_sha256)) {
    out_error = "RustDesk SHA-256 muss genau 64 Hex-Zeichen lang sein.";
    return false;
  }
  if (cfg.rustdesk_download_url.rfind("https://", 0) != 0) {
    out_error = "RustDesk Download-URL muss https:// verwenden.";
    return false;
  }
  return true;
}

bool load_config_from_file(const std::filesystem::path& path, OneClickConfig& out_cfg, std::string& out_error) {
  std::ifstream in(path, std::ios::binary);
  if (!in) {
    out_error = "Konfigurationsdatei konnte nicht geoeffnet werden.";
    return false;
  }
  std::ostringstream ss;
  ss << in.rdbuf();
  return parse_config_json(ss.str(), out_cfg, out_error);
}

bool load_config_from_module(OneClickConfig& out_cfg, std::string& out_error) {
  HMODULE mod = GetModuleHandleW(nullptr);
  HRSRC res = FindResourceW(mod, kConfigResourceName, MAKEINTRESOURCEW(10));  // RT_RCDATA
  if (!res) {
    out_error = "Keine eingebettete Konfiguration (WARTUNG_CFG) gefunden. Bitte ueber den Builder paketieren.";
    return false;
  }
  HGLOBAL loaded = LoadResource(mod, res);
  if (!loaded) {
    out_error = "Eingebettete Konfiguration konnte nicht geladen werden.";
    return false;
  }
  const DWORD sz = SizeofResource(mod, res);
  const void* ptr = LockResource(loaded);
  if (!ptr || sz == 0) {
    out_error = "Eingebettete Konfiguration ist leer.";
    return false;
  }
  std::string text(static_cast<const char*>(ptr), sz);
  return parse_config_json(text, out_cfg, out_error);
}

bool read_embedded_binary_from_module(std::vector<std::uint8_t>& out_bytes) {
  HMODULE mod = GetModuleHandleW(nullptr);
  HRSRC res = FindResourceW(mod, kBinaryResourceName, MAKEINTRESOURCEW(10));  // RT_RCDATA
  if (!res) return false;
  HGLOBAL loaded = LoadResource(mod, res);
  if (!loaded) return false;
  const DWORD sz = SizeofResource(mod, res);
  const void* ptr = LockResource(loaded);
  if (!ptr || sz == 0) return false;
  const auto* p = static_cast<const std::uint8_t*>(ptr);
  out_bytes.assign(p, p + sz);
  return true;
}

}  // namespace wartung
