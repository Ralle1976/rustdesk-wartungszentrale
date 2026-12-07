#include "core/config_payload.h"
#include "core/crypto_utils.h"
#include "core/rustdesk_ops.h"

#include <windows.h>

#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

namespace {

bool read_file_bytes(const std::filesystem::path& path,
                     std::vector<std::uint8_t>& out_bytes,
                     std::string& out_error) {
  std::ifstream in(path, std::ios::binary);
  if (!in) {
    out_error = "Datei konnte nicht geoeffnet werden.";
    return false;
  }
  in.seekg(0, std::ios::end);
  const auto sz = in.tellg();
  in.seekg(0, std::ios::beg);
  out_bytes.resize(static_cast<size_t>(sz));
  if (sz > 0 && !in.read(reinterpret_cast<char*>(out_bytes.data()), sz)) {
    out_error = "Datei konnte nicht gelesen werden.";
    return false;
  }
  return true;
}

void print_usage() {
  std::cerr << "Usage: wartung-pack --template <stub.exe> --config <cfg.json> --out <out.exe> "
               "[--embed-binary <rustdesk.exe>]\n";
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
  std::filesystem::path tpl_path;
  std::filesystem::path cfg_path;
  std::filesystem::path out_path;
  std::filesystem::path embed_bin_path;

  for (int i = 1; i < argc; ++i) {
    const std::string arg = wartung::wide_to_utf8(argv[i]);
    if (arg == "--template" && i + 1 < argc) tpl_path = argv[++i];
    else if (arg == "--config" && i + 1 < argc) cfg_path = argv[++i];
    else if (arg == "--out" && i + 1 < argc) out_path = argv[++i];
    else if (arg == "--embed-binary" && i + 1 < argc) embed_bin_path = argv[++i];
    else {
      print_usage();
      return 2;
    }
  }

  if (tpl_path.empty() || cfg_path.empty() || out_path.empty()) {
    print_usage();
    return 2;
  }

  wartung::OneClickConfig cfg;
  std::string err;
  if (!wartung::load_config_from_file(cfg_path, cfg, err)) {
    std::cerr << "Config-Fehler: " << err << "\n";
    return 3;
  }
  if (!wartung::validate_config(cfg, err)) {
    std::cerr << "Validierungs-Fehler: " << err << "\n";
    return 4;
  }

  std::vector<std::uint8_t> bin_bytes;
  if (!embed_bin_path.empty()) {
    if (!read_file_bytes(embed_bin_path, bin_bytes, err)) {
      std::cerr << "Embed-Binary-Fehler: " << err << "\n";
      return 5;
    }
    const std::string actual_sha = wartung::sha256_bytes(bin_bytes.data(), bin_bytes.size());
    if (actual_sha != wartung::to_lower_ascii(cfg.rustdesk_sha256)) {
      std::cerr << "SHA-256 Mismatch fuer --embed-binary: erwartet " << cfg.rustdesk_sha256
                << ", gefunden " << actual_sha << "\n";
      return 6;
    }
  }

  std::error_code ec;
  if (out_path.has_parent_path()) {
    std::filesystem::create_directories(out_path.parent_path(), ec);
  }
  if (!std::filesystem::copy_file(tpl_path, out_path,
                                  std::filesystem::copy_options::overwrite_existing, ec)) {
    std::cerr << "Kopieren des Stubs fehlgeschlagen.\n";
    return 7;
  }

  HANDLE hUpdate = BeginUpdateResourceW(out_path.c_str(), FALSE);
  if (!hUpdate) {
    std::cerr << "BeginUpdateResourceW fehlgeschlagen (" << GetLastError() << ").\n";
    return 8;
  }

  const std::string normalized_json = wartung::serialize_config_json(cfg);
  const WORD lang = MAKELANGID(LANG_NEUTRAL, SUBLANG_NEUTRAL);
  if (!UpdateResourceW(hUpdate, MAKEINTRESOURCEW(10), wartung::kConfigResourceName, lang,
                       const_cast<char*>(normalized_json.data()),
                       static_cast<DWORD>(normalized_json.size()))) {
    EndUpdateResourceW(hUpdate, TRUE);
    std::cerr << "UpdateResourceW(WARTUNG_CFG) fehlgeschlagen.\n";
    return 9;
  }

  if (!bin_bytes.empty()) {
    if (!UpdateResourceW(hUpdate, MAKEINTRESOURCEW(10), wartung::kBinaryResourceName, lang,
                         bin_bytes.data(), static_cast<DWORD>(bin_bytes.size()))) {
      EndUpdateResourceW(hUpdate, TRUE);
      std::cerr << "UpdateResourceW(RUSTDESK_BIN) fehlgeschlagen.\n";
      return 10;
    }
  }

  if (!EndUpdateResourceW(hUpdate, FALSE)) {
    std::cerr << "EndUpdateResourceW fehlgeschlagen (" << GetLastError() << ").\n";
    return 11;
  }

  std::cout << "OK: " << wartung::wide_to_utf8(out_path.wstring())
            << (bin_bytes.empty() ? " (download-on-demand)" : " (standalone-embedded)")
            << "\n";
  return 0;
}
